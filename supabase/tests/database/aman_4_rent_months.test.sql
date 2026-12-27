-- Rent is charged once per member and month (migration 288). Run with: supabase test db
-- People: 1 treasurer, 2 Alex (moves rooms), 3 Blake, 4 suspended treasurer, 5 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2880000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p288-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a288aaaa-0000-0000-0000-000000000000', 'Rent chapter', 'fraternity', 'A288ONE1', 'a288-one'),
  ('a288bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A288TWO2', 'a288-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a288aaaa-0000-0000-0000-000000000000', 'a2880000-0000-0000-0000-000000000001', 'treasurer', 'active'),
  ('a288aaaa-0000-0000-0000-000000000000', 'a2880000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a288aaaa-0000-0000-0000-000000000000', 'a2880000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a288aaaa-0000-0000-0000-000000000000', 'a2880000-0000-0000-0000-000000000004', 'treasurer', 'suspended'),
  ('a288bbbb-0000-0000-0000-000000000000', 'a2880000-0000-0000-0000-000000000005', 'owner', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2882000-0000-0000-0000-000000000002', 'a288aaaa-0000-0000-0000-000000000000', 'a2880000-0000-0000-0000-000000000002', 'Alex', 'p288-2@test.local'),
  ('a2882000-0000-0000-0000-000000000003', 'a288aaaa-0000-0000-0000-000000000000', 'a2880000-0000-0000-0000-000000000003', 'Blake', 'p288-3@test.local');
INSERT INTO payment_items (id, org_id, title, category, amount) VALUES
  ('a2885000-0000-0000-0000-000000000001', 'a288aaaa-0000-0000-0000-000000000000', 'Housing rent', 'housing', 0);
INSERT INTO housing_rooms (id, org_id, room_number, monthly_rent) VALUES
  ('a2884000-0000-0000-0000-000000000001', 'a288aaaa-0000-0000-0000-000000000000', '101', 500),
  ('a2884000-0000-0000-0000-000000000002', 'a288aaaa-0000-0000-0000-000000000000', '102', 650);
-- Alex: semester rent in 101 until March 15, then monthly in 102. Blake: monthly in 101 after that.
INSERT INTO housing_assignments (id, room_id, member_id, move_in, move_out, rent_period) VALUES
  ('a2886000-0000-0000-0000-000000000001', 'a2884000-0000-0000-0000-000000000001', 'a2882000-0000-0000-0000-000000000002', '2027-01-01', '2027-03-15', 'semester'),
  ('a2886000-0000-0000-0000-000000000002', 'a2884000-0000-0000-0000-000000000002', 'a2882000-0000-0000-0000-000000000002', '2027-03-16', NULL, 'monthly'),
  ('a2886000-0000-0000-0000-000000000003', 'a2884000-0000-0000-0000-000000000001', 'a2882000-0000-0000-0000-000000000003', '2027-03-16', NULL, 'monthly');

-- One planned charge, as the app sends it.
CREATE FUNCTION pg_temp.charge(p_member int, p_stay int, p_period text, p_months text[], p_amount numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('member_id', 'a2882000-0000-0000-0000-00000000000' || p_member, 'assignment_id', 'a2886000-0000-0000-0000-00000000000' || p_stay,
    'period', p_period, 'months', p_months, 'amount', p_amount, 'due_date', '2027-03-01', 'notes', 'Rent');
$$;
CREATE FUNCTION pg_temp.post(VARIADIC p_charges jsonb[]) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.post_housing_rent('a288aaaa-0000-0000-0000-000000000000', 'a2885000-0000-0000-0000-000000000001', to_jsonb(p_charges));
$$;
CREATE FUNCTION pg_temp.months(p_member int) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(right(month, 2), ' ' ORDER BY month) FROM public.housing_rent_months WHERE member_id = ('a2882000-0000-0000-0000-00000000000' || p_member)::uuid;
$$;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── A semester, then the room's price changes ────────────────
SELECT is(pg_temp.post(pg_temp.charge(2, 1, 'term:2027-01-01', ARRAY['2027-01', '2027-02', '2027-03'], 1500)), '{"created": 1, "skipped": 0, "changed": 0}', 'semester rent for January to March is posted');
SELECT is(pg_temp.months(2), '01 02 03', 'and those three months are written down');
UPDATE housing_rooms SET monthly_rent = 750 WHERE id = 'a2884000-0000-0000-0000-000000000001';
SELECT is(pg_temp.months(2), '01 02 03', 'a new room price changes nothing already charged');
SELECT is(pg_temp.post(pg_temp.charge(2, 2, '2027-03', ARRAY['2027-03'], 650), pg_temp.charge(2, 2, '2027-04', ARRAY['2027-04'], 650), pg_temp.charge(3, 3, '2027-03', ARRAY['2027-03'], 750)),
  '{"created": 2, "skipped": 1, "changed": 0}', 'March is not charged again in the new room; April is, and so is someone else''s March');
SELECT is(pg_temp.months(2), '01 02 03 04', 'one row for each month');
SELECT is(pg_temp.post(pg_temp.charge(2, 2, '2027-04', ARRAY['2027-04'], 650)), '{"created": 0, "skipped": 1, "changed": 0}', 'running it again charges nothing');
SELECT is(pg_temp.post(pg_temp.charge(3, 3, 'term:2027-01-01', ARRAY['2027-03', '2027-04', '2027-05'], 2250)), '{"created": 0, "skipped": 1, "changed": 0}', 'a semester that overlaps one charged month is left out whole');
SELECT is(pg_temp.months(3), '03', 'and holds none of its months');

-- ── However a charge is written ──────────────────────────────
SELECT throws_ok($$INSERT INTO payments (org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
  ('a288aaaa-0000-0000-0000-000000000000', 'a2882000-0000-0000-0000-000000000002', 650, 'a2886000-0000-0000-0000-000000000002', '2027-03')$$,
  '23505', 'This member is already charged rent for March 2027.', 'a charge written straight to the table follows the same rule');
SELECT throws_ok($$SELECT post_housing_rent('a288bbbb-0000-0000-0000-000000000000', 'a2885000-0000-0000-0000-000000000001', '[]')$$, '23514', NULL, 'a run cannot use another chapter''s payment item');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"a2880000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$INSERT INTO payments (id, org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
  ('a2887000-0000-0000-0000-000000000005', 'a288aaaa-0000-0000-0000-000000000000', 'a2882000-0000-0000-0000-000000000002', 650, 'a2886000-0000-0000-0000-000000000002', '2027-05')$$, 'a treasurer can still charge a free month by hand');
SELECT throws_ok($$INSERT INTO payments (org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
  ('a288aaaa-0000-0000-0000-000000000000', 'a2882000-0000-0000-0000-000000000002', 650, 'a2886000-0000-0000-0000-000000000001', '2027-05')$$, '23505', NULL, 'but not the same month twice');
SELECT lives_ok($$DELETE FROM payments WHERE id = 'a2887000-0000-0000-0000-000000000005'$$, 'they delete that charge');
SELECT throws_ok($$SELECT post_housing_rent('a288aaaa-0000-0000-0000-000000000000', 'a2885000-0000-0000-0000-000000000001', '[]')$$, '42501', NULL, 'nobody signed in runs the server''s step, a treasurer included');
SELECT throws_ok($$SELECT count(*) FROM housing_rent_months$$, '42501', NULL, 'or reads its list');
SELECT set_config('request.jwt.claims', '{"sub":"a2880000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$INSERT INTO payments (org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
  ('a288aaaa-0000-0000-0000-000000000000', 'a2882000-0000-0000-0000-000000000002', 650, 'a2886000-0000-0000-0000-000000000002', '2027-05')$$, '42501', NULL, 'a suspended treasurer charges nobody');
SELECT set_config('request.jwt.claims', '{"sub":"a2880000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments), 0::bigint, 'another chapter sees none of it');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT post_housing_rent('a288aaaa-0000-0000-0000-000000000000', 'a2885000-0000-0000-0000-000000000001', '[]')$$, '42501', NULL, 'nor does a signed-out person');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SELECT is(pg_temp.months(2), '01 02 03 04', 'deleting a charge frees its month');

-- ── Charges from before this ─────────────────────────────────
SELECT is(default_rent_months('2027-03'), ARRAY['2027-03'], 'a monthly charge is its own month');
SELECT is(default_rent_months('term:2027-01-01', '2027-03-16'), ARRAY['2027-03', '2027-04', '2027-05'], 'an older semester charge counts from the stay to the end of the semester');
SELECT is(default_rent_months('term:2026-08-15'), ARRAY['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'], 'or for the whole semester');

-- ── A semester run and the monthly run at the same moment ────
-- Two real connections. Their rows are committed and removed again. Local and CI databases only.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a288_one', 'a288_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.payments WHERE org_id = 'a288cccc-0000-0000-0000-000000000000';
  DELETE FROM public.organizations WHERE id = 'a288cccc-0000-0000-0000-000000000000';
$$::text AS sql;
SELECT extensions.dblink_exec('a288_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a288_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a288cccc-0000-0000-0000-000000000000', 'Two runs', 'fraternity', 'A288TWOR', 'a288-two-runs');
  INSERT INTO public.member_profiles (id, org_id, full_name, email) VALUES ('a2882000-0000-0000-0000-000000000009', 'a288cccc-0000-0000-0000-000000000000', 'Casey', 'p288-9@test.local');
  INSERT INTO public.payment_items (id, org_id, title, category, amount) VALUES ('a2885000-0000-0000-0000-000000000009', 'a288cccc-0000-0000-0000-000000000000', 'Housing rent', 'housing', 0);
  INSERT INTO public.housing_rooms (id, org_id, room_number, monthly_rent) VALUES ('a2884000-0000-0000-0000-000000000009', 'a288cccc-0000-0000-0000-000000000000', '9', 500);
  INSERT INTO public.housing_assignments (id, room_id, member_id, move_in, move_out) VALUES
    ('a2886000-0000-0000-0000-000000000008', 'a2884000-0000-0000-0000-000000000009', 'a2882000-0000-0000-0000-000000000009', '2027-01-01', '2027-03-15'),
    ('a2886000-0000-0000-0000-000000000009', 'a2884000-0000-0000-0000-000000000009', 'a2882000-0000-0000-0000-000000000009', '2027-03-16', NULL);
$$);
SELECT extensions.dblink_exec(c, 'SET ROLE service_role') FROM unnest(ARRAY['a288_one', 'a288_two']) AS c;
SELECT extensions.dblink_exec('a288_one', 'BEGIN');
SELECT is((SELECT r FROM extensions.dblink('a288_one', $$ SELECT public.post_housing_rent('a288cccc-0000-0000-0000-000000000000', 'a2885000-0000-0000-0000-000000000009',
  '[{"member_id":"a2882000-0000-0000-0000-000000000009","assignment_id":"a2886000-0000-0000-0000-000000000008","period":"term:2027-01-01","months":["2027-01","2027-02","2027-03"],"amount":1500,"due_date":"2027-01-01"}]') $$) AS t(r jsonb)),
  '{"created": 1, "skipped": 0, "changed": 0}', 'the semester run posts January to March');
SELECT extensions.dblink_send_query('a288_two', $$ SELECT public.post_housing_rent('a288cccc-0000-0000-0000-000000000000', 'a2885000-0000-0000-0000-000000000009',
  '[{"member_id":"a2882000-0000-0000-0000-000000000009","assignment_id":"a2886000-0000-0000-0000-000000000009","period":"2027-03","months":["2027-03"],"amount":500,"due_date":"2027-03-16"}]') $$);
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a288_two'), 1, 'the monthly run waits for it');
SELECT extensions.dblink_exec('a288_one', 'COMMIT');
SELECT is((SELECT r FROM extensions.dblink_get_result('a288_two') AS t(r jsonb)), '{"created": 0, "skipped": 1, "changed": 0}', 'and leaves March alone');
SELECT * FROM extensions.dblink_get_result('a288_two') AS t(r jsonb);
SELECT is((SELECT count(*) FROM payments WHERE org_id = 'a288cccc-0000-0000-0000-000000000000'), 1::bigint, 'one charge covers March');
SELECT extensions.dblink_exec('a288_one', 'RESET ROLE');
SELECT extensions.dblink_exec('a288_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM organizations WHERE id = 'a288cccc-0000-0000-0000-000000000000'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a288_one', 'a288_two']) AS c;

SELECT * FROM finish();
ROLLBACK;
