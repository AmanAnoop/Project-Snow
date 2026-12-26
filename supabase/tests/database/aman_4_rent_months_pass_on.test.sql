-- A month stays held while any charge for it remains (migration 296). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES ('a2960000-0000-0000-0000-000000000001', 'p296-1@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a296aaaa-0000-0000-0000-000000000000', 'Rent chapter', 'fraternity', 'A296ONE1', 'a296-one');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a296aaaa-0000-0000-0000-000000000000', 'a2960000-0000-0000-0000-000000000001', 'treasurer', 'active');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a2962000-0000-0000-0000-000000000001', 'a296aaaa-0000-0000-0000-000000000000', 'Alex', 'p296-a@test.local'),
  ('a2962000-0000-0000-0000-000000000002', 'a296aaaa-0000-0000-0000-000000000000', 'Blake', 'p296-b@test.local');
INSERT INTO housing_rooms (id, org_id, room_number, monthly_rent) VALUES
  ('a2964000-0000-0000-0000-000000000001', 'a296aaaa-0000-0000-0000-000000000000', '101', 500);
INSERT INTO housing_assignments (id, room_id, member_id, rent_period)
SELECT ('a2966000-0000-0000-0000-00000000000' || g)::uuid, 'a2964000-0000-0000-0000-000000000001', 'a2962000-0000-0000-0000-000000000001', 'monthly' FROM generate_series(1, 3) g;

-- As before 288: March charged in two rooms, then a semester over January to
-- March in a third. The first charge holds each month.
ALTER TABLE payments DISABLE TRIGGER payments_hold_rent_months_insert;
INSERT INTO payments (id, org_id, member_id, amount, housing_assignment_id, rent_period, rent_months, created_at) VALUES
  ('a2967000-0000-0000-0000-000000000001', 'a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 500, 'a2966000-0000-0000-0000-000000000001', '2027-03', NULL, now() - interval '3 days'),
  ('a2967000-0000-0000-0000-000000000002', 'a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 500, 'a2966000-0000-0000-0000-000000000002', '2027-03', NULL, now() - interval '2 days'),
  ('a2967000-0000-0000-0000-000000000003', 'a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 1500, 'a2966000-0000-0000-0000-000000000003', 'term:2027-01-01', '{2027-01,2027-02,2027-03}', now() - interval '1 day');
ALTER TABLE payments ENABLE TRIGGER payments_hold_rent_months_insert;
INSERT INTO housing_rent_months (org_id, member_id, month, payment_id) VALUES
  ('a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', '2027-01', 'a2967000-0000-0000-0000-000000000003'),
  ('a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', '2027-02', 'a2967000-0000-0000-0000-000000000003'),
  ('a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', '2027-03', 'a2967000-0000-0000-0000-000000000001');

CREATE FUNCTION pg_temp.holders(p_member int DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(month, 2) || '=' || right(payment_id::text, 1), ' ' ORDER BY month), '')
  FROM housing_rent_months WHERE member_id = ('a2962000-0000-0000-0000-00000000000' || p_member)::uuid
$$;
CREATE FUNCTION pg_temp.charge_march() RETURNS text LANGUAGE sql AS $$
  SELECT $q$INSERT INTO payments (org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
    ('a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 500, 'a2966000-0000-0000-0000-000000000001', '2027-03')$q$
$$;

SELECT is(pg_temp.holders(), '01=3 02=3 03=1', 'the first charge holds March');
SELECT set_config('request.jwt.claims', '{"sub":"a2960000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DELETE FROM payments WHERE id = 'a2967000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT is(pg_temp.holders(), '01=3 02=3 03=2', 'when a treasurer deletes it, the oldest charge left takes March over');
SELECT throws_ok(pg_temp.charge_march(), '23505', NULL, 'so March can''t be charged again');
DELETE FROM payments WHERE id = 'a2967000-0000-0000-0000-000000000002';
SELECT is(pg_temp.holders(), '01=3 02=3 03=3', 'and again, down to the semester charge');
SELECT throws_ok(pg_temp.charge_march(), '23505', NULL, 'still charged once');
DELETE FROM payments WHERE id = 'a2967000-0000-0000-0000-000000000003';
SELECT is(pg_temp.holders(), '', 'with no charge left, the months are free');
SELECT lives_ok(pg_temp.charge_march(), 'and March can be charged');

-- Moving a charge to another month frees only what nothing else covers.
ALTER TABLE payments DISABLE TRIGGER payments_hold_rent_months_insert;
INSERT INTO payments (id, org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
  ('a2967000-0000-0000-0000-000000000005', 'a296aaaa-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000001', 500, 'a2966000-0000-0000-0000-000000000002', '2027-03');
ALTER TABLE payments ENABLE TRIGGER payments_hold_rent_months_insert;
UPDATE payments SET rent_period = '2027-04' WHERE member_id = 'a2962000-0000-0000-0000-000000000001' AND rent_period = '2027-03' AND id <> 'a2967000-0000-0000-0000-000000000005';
SELECT is((SELECT string_agg(right(month, 2), ' ' ORDER BY month) FROM housing_rent_months WHERE member_id = 'a2962000-0000-0000-0000-000000000001'), '03 04', 'the charge left behind keeps March');

-- Removing the person or the chapter still works.
SELECT lives_ok($$DELETE FROM member_profiles WHERE id = 'a2962000-0000-0000-0000-000000000001'$$, 'a member with rent charges can be removed');
SELECT is(pg_temp.holders(), '', 'with their months');
SELECT lives_ok($$DELETE FROM organizations WHERE id = 'a296aaaa-0000-0000-0000-000000000000'$$, 'and a chapter too');

-- ═══ The other old bill, and changing one that shares a month ═══
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES ('a296bbbb-0000-0000-0000-000000000000', 'More rent', 'fraternity', 'A296TWO2', 'a296-two');
INSERT INTO member_profiles (id, org_id, full_name, email)
SELECT ('a2962000-0000-0000-0000-00000000000' || g)::uuid, 'a296bbbb-0000-0000-0000-000000000000', 'Person ' || g, 'p296-' || g || '@more.test' FROM generate_series(3, 6) g;
INSERT INTO payment_items (id, org_id, title, category, amount) VALUES ('a2965000-0000-0000-0000-000000000001', 'a296bbbb-0000-0000-0000-000000000000', 'Housing rent', 'housing', 0);
INSERT INTO housing_rooms (id, org_id, room_number, capacity, monthly_rent) VALUES
  ('a2964000-0000-0000-0000-000000000011', 'a296bbbb-0000-0000-0000-000000000000', '11', 9, 500), ('a2964000-0000-0000-0000-000000000012', 'a296bbbb-0000-0000-0000-000000000000', '12', 9, 600);
-- Person g's first stay is 1g in room 11, and the second is 2g in room 12.
INSERT INTO housing_assignments (id, room_id, member_id, move_in, move_out, rent_period)
SELECT ('a2966000-0000-0000-0000-0000000000' || r || g)::uuid, ('a2964000-0000-0000-0000-00000000001' || r)::uuid, ('a2962000-0000-0000-0000-00000000000' || g)::uuid,
  CASE r WHEN 1 THEN '2027-01-01' ELSE '2027-03-16' END::date, CASE r WHEN 1 THEN '2027-03-15'::date END, CASE r WHEN 1 THEN 'semester' ELSE 'monthly' END
FROM generate_series(3, 6) g, generate_series(1, 2) r;

-- Person 3: March billed twice before 288, and a semester that shares it.
ALTER TABLE payments DISABLE TRIGGER payments_hold_rent_months_insert;
INSERT INTO payments (id, org_id, member_id, amount, housing_assignment_id, rent_period, rent_months, created_at) VALUES
  ('a2967000-0000-0000-0000-000000000031', 'a296bbbb-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000003', 600, 'a2966000-0000-0000-0000-000000000023', '2027-03', NULL, now() - interval '2 days'),
  ('a2967000-0000-0000-0000-000000000032', 'a296bbbb-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000003', 1500, 'a2966000-0000-0000-0000-000000000013', 'term:2027-01-01', '{2027-01,2027-02,2027-03}', now() - interval '1 day');
ALTER TABLE payments ENABLE TRIGGER payments_hold_rent_months_insert;
INSERT INTO housing_rent_months (org_id, member_id, month, payment_id) VALUES
  ('a296bbbb-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000003', '2027-01', 'a2967000-0000-0000-0000-000000000032'),
  ('a296bbbb-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000003', '2027-02', 'a2967000-0000-0000-0000-000000000032'),
  ('a296bbbb-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000003', '2027-03', 'a2967000-0000-0000-0000-000000000031');
SELECT is(pg_temp.holders(3), '01=2 02=2 03=1', 'the older bill holds the shared month');
SELECT lives_ok($$UPDATE payments SET rent_months = '{2027-01,2027-02,2027-03,2027-04}' WHERE id = 'a2967000-0000-0000-0000-000000000032'$$, 'a bill that shares a month can still be given another one');
SELECT is(pg_temp.holders(3), '01=2 02=2 03=1 04=2', 'the shared month stays where it was');
INSERT INTO payments (id, org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
  ('a2967000-0000-0000-0000-000000000035', 'a296bbbb-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000003', 600, 'a2966000-0000-0000-0000-000000000023', '2027-05');
SELECT throws_ok($$UPDATE payments SET rent_months = '{2027-01,2027-02,2027-03,2027-04,2027-05}' WHERE id = 'a2967000-0000-0000-0000-000000000032'$$, '23505', NULL, 'but not a month someone else already charged');
DELETE FROM payments WHERE id = 'a2967000-0000-0000-0000-000000000035';
DELETE FROM payments WHERE id = 'a2967000-0000-0000-0000-000000000032';
SELECT is(pg_temp.holders(3), '03=1', 'deleting the newer bill leaves March with the older one');
SELECT throws_ok($$INSERT INTO payments (org_id, member_id, amount, housing_assignment_id, rent_period) VALUES
  ('a296bbbb-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000003', 500, 'a2966000-0000-0000-0000-000000000013', '2027-03')$$, '23505', NULL, 'so March still can''t be charged again');

-- ═══ Posting ══════════════════════════════════════════════════
-- One planned charge for person m's stay, with the stay as it is now.
CREATE FUNCTION pg_temp.plan(p_member int, p_stay int, p_period text, p_months text[], p_amount numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('member_id', a.member_id, 'assignment_id', a.id, 'period', p_period, 'months', p_months, 'amount', p_amount, 'due_date', '2027-01-01',
    'seen', jsonb_build_object('room_id', a.room_id, 'move_in', a.move_in, 'move_out', a.move_out, 'rent_amount', a.rent_amount, 'rent_period', a.rent_period, 'room_rent', r.monthly_rent))
  FROM housing_assignments a JOIN housing_rooms r ON r.id = a.room_id WHERE a.id = ('a2966000-0000-0000-0000-0000000000' || p_stay || p_member)::uuid;
$$;
CREATE FUNCTION pg_temp.post(VARIADIC p_charges jsonb[]) RETURNS text LANGUAGE sql AS $$
  SELECT format('%s created, %s taken, %s changed', j ->> 'created', j ->> 'skipped', j ->> 'changed')
  FROM (SELECT public.post_housing_rent('a296bbbb-0000-0000-0000-000000000000', 'a2965000-0000-0000-0000-000000000001', to_jsonb(p_charges)) AS j) x;
$$;

-- A price set for the whole term, when April is already charged in another room.
SELECT is(pg_temp.post(pg_temp.plan(4, 2, '2027-04', '{2027-04}', 600)), '1 created, 0 taken, 0 changed', 'April is charged in the new room');
SELECT is(pg_temp.post(pg_temp.plan(4, 1, 'term:2027-01-01', '{2027-01,2027-02,2027-03,2027-04,2027-05}', 2400)), '0 created, 1 taken, 0 changed', 'a set price that covers April too is not charged');
SELECT is((SELECT string_agg(rent_period, ' ') FROM payments WHERE member_id = 'a2962000-0000-0000-0000-000000000004'), '2027-04', 'nor any part of it');
SELECT is((SELECT string_agg(month, ' ') FROM housing_rent_months WHERE member_id = 'a2962000-0000-0000-0000-000000000004'), '2027-04', 'and it holds no month, so an officer can charge the rest');

-- A stay that got longer after its semester was posted.
SELECT is(pg_temp.post(pg_temp.plan(5, 1, 'term:2027-01-01', '{2027-01,2027-02,2027-03}', 1500)), '1 created, 0 taken, 0 changed', 'January to March is posted');
DELETE FROM housing_assignments WHERE id = 'a2966000-0000-0000-0000-000000000025';
UPDATE housing_assignments SET move_out = '2027-05-31' WHERE id = 'a2966000-0000-0000-0000-000000000015';
SELECT is(pg_temp.post(pg_temp.plan(5, 1, '2027-04', '{2027-04}', 500), pg_temp.plan(5, 1, '2027-05', '{2027-05}', 500)), '2 created, 0 taken, 0 changed', 'April and May are charged once they are added');
SELECT is(pg_temp.post(pg_temp.plan(5, 1, '2027-04', '{2027-04}', 500), pg_temp.plan(5, 1, '2027-05', '{2027-05}', 500)), '0 created, 2 taken, 0 changed', 'and never again');
SELECT is((SELECT sum(amount) FROM payments WHERE member_id = 'a2962000-0000-0000-0000-000000000005'), 2500::numeric, 'five months at $500');

-- A room that changed between planning and posting.
CREATE TEMP TABLE planned AS SELECT pg_temp.plan(6, 2, '2027-04', '{2027-04}', 600) AS c;
UPDATE housing_rooms SET monthly_rent = 700 WHERE id = 'a2964000-0000-0000-0000-000000000012';
SELECT is((SELECT pg_temp.post(c) FROM planned), '0 created, 0 taken, 1 changed', 'a new price is not charged at the old amount');
UPDATE housing_rooms SET monthly_rent = 600 WHERE id = 'a2964000-0000-0000-0000-000000000012';
UPDATE housing_assignments SET move_out = '2027-03-31' WHERE id = 'a2966000-0000-0000-0000-000000000026';
SELECT is((SELECT pg_temp.post(c) FROM planned), '0 created, 0 taken, 1 changed', 'nor someone who has since moved out');
UPDATE housing_assignments SET move_out = NULL WHERE id = 'a2966000-0000-0000-0000-000000000026';
SELECT is((SELECT pg_temp.post(c) FROM planned), '1 created, 0 taken, 0 changed', 'when nothing changed, it posts');

-- Who can run it.
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT post_housing_rent('a296bbbb-0000-0000-0000-000000000000', 'a2965000-0000-0000-0000-000000000001', '[]')$$, '42501', NULL, 'nobody signed in calls the posting step');
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT post_housing_rent('a296bbbb-0000-0000-0000-000000000000', 'a2965000-0000-0000-0000-000000000001', '[]')$$, '42501', NULL, 'nor signed out');
RESET ROLE;

-- ═══ Two people at once ═══════════════════════════════════════
-- Real connections. Their rows are committed and removed again. Local and CI databases only.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a296_one', 'a296_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.payments WHERE org_id = 'a296cccc-0000-0000-0000-000000000000';
  DELETE FROM public.organizations WHERE id = 'a296cccc-0000-0000-0000-000000000000';
$$::text AS sql;
SELECT extensions.dblink_exec('a296_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a296_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a296cccc-0000-0000-0000-000000000000', 'At once', 'fraternity', 'A296CCC3', 'a296-three');
  INSERT INTO public.member_profiles (id, org_id, full_name, email) VALUES ('a2962000-0000-0000-0000-000000000009', 'a296cccc-0000-0000-0000-000000000000', 'Casey', 'casey@p296.test');
  INSERT INTO public.payment_items (id, org_id, title, category, amount) VALUES ('a2965000-0000-0000-0000-000000000009', 'a296cccc-0000-0000-0000-000000000000', 'Housing rent', 'housing', 0);
  INSERT INTO public.housing_rooms (id, org_id, room_number, monthly_rent) VALUES ('a2964000-0000-0000-0000-000000000019', 'a296cccc-0000-0000-0000-000000000000', '19', 500);
  INSERT INTO public.housing_assignments (id, room_id, member_id, move_in) VALUES
    ('a2966000-0000-0000-0000-000000000091', 'a2964000-0000-0000-0000-000000000019', 'a2962000-0000-0000-0000-000000000009', '2027-01-01'),
    ('a2966000-0000-0000-0000-000000000092', 'a2964000-0000-0000-0000-000000000019', 'a2962000-0000-0000-0000-000000000009', '2027-01-01');
  ALTER TABLE public.payments DISABLE TRIGGER payments_hold_rent_months_insert;
  INSERT INTO public.payments (id, org_id, member_id, amount, housing_assignment_id, rent_period, created_at) VALUES
    ('a2967000-0000-0000-0000-000000000091', 'a296cccc-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000009', 500, 'a2966000-0000-0000-0000-000000000091', '2027-03', now() - interval '2 days'),
    ('a2967000-0000-0000-0000-000000000092', 'a296cccc-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000009', 500, 'a2966000-0000-0000-0000-000000000092', '2027-03', now() - interval '1 day');
  ALTER TABLE public.payments ENABLE TRIGGER payments_hold_rent_months_insert;
  INSERT INTO public.housing_rent_months (org_id, member_id, month, payment_id) VALUES
    ('a296cccc-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000009', '2027-03', 'a2967000-0000-0000-0000-000000000091');
$$);
CREATE FUNCTION pg_temp.post_sql(p_period text, p_rent int) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.post_housing_rent(%L, %L, %L)::text', 'a296cccc-0000-0000-0000-000000000000', 'a2965000-0000-0000-0000-000000000009',
    jsonb_build_array(jsonb_build_object('member_id', 'a2962000-0000-0000-0000-000000000009', 'assignment_id', 'a2966000-0000-0000-0000-000000000091',
      'period', p_period, 'months', ARRAY[p_period], 'amount', p_rent, 'due_date', '2027-04-01', 'seen', jsonb_build_object('room_id', 'a2964000-0000-0000-0000-000000000019',
      'move_in', '2027-01-01', 'move_out', NULL, 'rent_amount', NULL, 'rent_period', 'monthly', 'room_rent', p_rent))));
$$;
-- Waits for the second connection's answer and clears it.
CREATE FUNCTION pg_temp.answer_two() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  SELECT r INTO v FROM extensions.dblink_get_result('a296_two', false) AS t(r text);
  PERFORM * FROM extensions.dblink_get_result('a296_two', false) AS t(r text);
  RETURN v;
END;
$$;

-- One officer deletes a bill for March while the run tries to charge March.
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT extensions.dblink_exec('a296_one', $$DELETE FROM public.payments WHERE id = 'a2967000-0000-0000-0000-000000000091'$$);
SELECT extensions.dblink_send_query('a296_two', pg_temp.post_sql('2027-03', 500));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a296_two'), 1, 'the run waits for the delete');
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two()::jsonb, '{"created": 0, "skipped": 1, "changed": 0}', 'and finds March held by the bill that is left');

-- A price change while the run is posting April.
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT extensions.dblink_exec('a296_one', $$UPDATE public.housing_rooms SET monthly_rent = 800 WHERE id = 'a2964000-0000-0000-0000-000000000019'$$);
SELECT extensions.dblink_send_query('a296_two', pg_temp.post_sql('2027-04', 500));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a296_two'), 1, 'the run waits for the new price');
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two()::jsonb, '{"created": 0, "skipped": 0, "changed": 1}', 'and does not charge the old one');

-- Two runs for the same month.
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT is((SELECT r::jsonb FROM extensions.dblink('a296_one', pg_temp.post_sql('2027-04', 800)) AS t(r text)), '{"created": 1, "skipped": 0, "changed": 0}', 'one officer posts April');
SELECT extensions.dblink_send_query('a296_two', pg_temp.post_sql('2027-04', 800));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a296_two'), 1, 'the other waits');
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two()::jsonb, '{"created": 0, "skipped": 1, "changed": 0}', 'and April is charged once');

-- Both bills for one month deleted at the same moment.
SELECT extensions.dblink_exec('a296_one', $$
  ALTER TABLE public.payments DISABLE TRIGGER payments_hold_rent_months_insert;
  INSERT INTO public.payments (id, org_id, member_id, amount, housing_assignment_id, rent_period, created_at) VALUES
    ('a2967000-0000-0000-0000-000000000093', 'a296cccc-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000009', 500, 'a2966000-0000-0000-0000-000000000091', '2027-03', now());
  ALTER TABLE public.payments ENABLE TRIGGER payments_hold_rent_months_insert;
$$);
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT extensions.dblink_exec('a296_one', $$DELETE FROM public.payments WHERE id = 'a2967000-0000-0000-0000-000000000093'$$);
SELECT extensions.dblink_send_query('a296_two', $$WITH d AS (DELETE FROM public.payments WHERE id = 'a2967000-0000-0000-0000-000000000092' RETURNING id) SELECT count(*)::text FROM d$$);
SELECT pg_sleep(0.5);
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two(), '1', 'both deletes go through');
SELECT is((SELECT count(*) FROM housing_rent_months WHERE member_id = 'a2962000-0000-0000-0000-000000000009' AND month = '2027-03'), 0::bigint, 'and March is free, with no bill left for it');

SELECT extensions.dblink_exec('a296_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM organizations WHERE id = 'a296cccc-0000-0000-0000-000000000000'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a296_one', 'a296_two']) AS c;

SELECT * FROM finish();
ROLLBACK;
