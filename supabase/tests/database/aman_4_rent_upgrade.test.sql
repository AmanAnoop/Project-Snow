-- The upgrade of rent bills from before 288. Run with: supabase test db
-- This takes the database back to before 288, adds bills the way the app made
-- them then, and runs the real migrations 288 to 296 on them, from the copy the
-- database keeps of every migration it ran. Everything is put back at the end.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── Back to before 288 ───────────────────────────────────────
DROP TRIGGER payments_fill_rent_months ON public.payments;
DROP TRIGGER payments_hold_rent_months_insert ON public.payments;
DROP TRIGGER payments_hold_rent_months_update ON public.payments;
DROP TRIGGER payments_pass_on_rent_months_delete ON public.payments;
DROP TRIGGER payments_pass_on_rent_months_update ON public.payments;
DROP TABLE public.housing_rent_checks;
DROP TABLE public.housing_rent_months;
ALTER TABLE public.payments DROP COLUMN rent_months;
DROP FUNCTION public.confirm_rent_months(uuid, text[]), public.payments_pass_on_rent_months(), public.payments_hold_rent_months(),
  public.payments_fill_rent_months(), public.default_rent_months(text, date), public.post_housing_rent(uuid, uuid, jsonb);

CREATE FUNCTION pg_temp.run_migrations(p_from int, p_to int) RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  s record;
  v_files int := 0;
BEGIN
  FOR s IN SELECT m.version, m.statements FROM supabase_migrations.schema_migrations m
    WHERE m.version ~ '^[0-9]{3}$' AND m.version::int BETWEEN p_from AND p_to ORDER BY m.version::int
  LOOP
    v_files := v_files + 1;
    FOR i IN 1 .. cardinality(s.statements) LOOP EXECUTE s.statements[i]; END LOOP;
  END LOOP;
  RETURN v_files;
END;
$$;

-- ── Bills as the app made them ───────────────────────────────
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES ('a2980000-0000-0000-0000-000000000000', 'Upgrade', 'fraternity', 'A298ONE1', 'a298-one');
INSERT INTO payment_items (id, org_id, title, category, amount) VALUES ('a2985000-0000-0000-0000-000000000001', 'a2980000-0000-0000-0000-000000000000', 'Housing rent', 'housing', 0);
INSERT INTO housing_rooms (id, org_id, room_number, capacity, monthly_rent) VALUES
  ('a2984000-0000-0000-0000-000000000001', 'a2980000-0000-0000-0000-000000000000', '1', 30, 500), ('a2984000-0000-0000-0000-000000000002', 'a2980000-0000-0000-0000-000000000000', '2', 30, 600);
CREATE TEMP TABLE person (n int, name text, term date, term_end date, move_in date, move_out date, price numeric, amount numeric, label text, made timestamptz);
INSERT INTO person VALUES
  -- December to May in one run. 1 and 2 were also billed for January in another room.
  (1, 'long and January', '2026-12-01', '2027-05-31', NULL, NULL, NULL, 3000, 'Winter and spring', '2026-12-01 12:00+00'),
  (2, 'long and January', '2026-12-01', '2027-05-31', NULL, NULL, NULL, 3000, 'Winter and spring', '2026-12-01 12:00+00'),
  (3, 'set price', '2026-12-01', '2027-05-31', NULL, NULL, 2400, 2400, 'Winter and spring', '2026-12-01 12:00+00'),
  (4, 'price changed since', '2026-12-01', '2027-05-31', NULL, NULL, NULL, 2700, 'Winter and spring', '2026-12-01 12:00+00'),
  -- The same first day two days later, but that run ended in February.
  (5, 'short run', '2026-12-01', '2027-02-28', NULL, NULL, NULL, 1500, 'Winter only', '2026-12-03 12:00+00'),
  -- Moved in after the standard spring ends. 7 has no log of its run.
  (6, 'late move-in', '2027-01-01', '2027-08-15', '2027-06-10', NULL, NULL, 1500, 'January to August', '2027-01-05 12:00+00'),
  (7, 'late move-in, no log', '2027-01-02', NULL, '2027-06-10', NULL, NULL, 1500, 'January to August', '2027-01-05 12:00+00'),
  (8, 'December, no log', '2026-12-05', NULL, NULL, NULL, NULL, 3000, 'Winter and spring', '2026-12-05 12:00+00'),
  -- Two officers posted the same first day within a minute, with different ends.
  (9, 'two runs at once', '2026-12-09', '2027-05-31', NULL, NULL, NULL, 3000, 'Break', '2026-12-09 12:00+00'),
  -- An ordinary spring, and one the member left in March.
  (10, 'ordinary', '2027-01-01', '2027-05-31', NULL, NULL, NULL, 2500, 'Spring 2027', '2027-01-04 12:00+00'),
  (11, 'moved out', '2027-01-01', '2027-05-31', NULL, '2027-03-15', NULL, 1500, 'Spring 2027', '2027-01-04 12:00+00'),
  (12, 'stay gone', '2027-01-01', '2027-05-31', NULL, NULL, NULL, 2500, 'Spring 2027', '2027-01-04 12:00+00');
INSERT INTO member_profiles (id, org_id, full_name, email)
SELECT ('a2982000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'a2980000-0000-0000-0000-000000000000', name, 'p298-' || n || '@old.test' FROM person;
INSERT INTO housing_assignments (id, room_id, member_id, move_in, move_out, rent_amount, rent_period)
SELECT ('a2986000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'a2984000-0000-0000-0000-000000000001', ('a2982000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, move_in, move_out, price, 'semester' FROM person;
INSERT INTO housing_assignments (id, room_id, member_id, rent_period)
SELECT ('a2986000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid, 'a2984000-0000-0000-0000-000000000002', ('a2982000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'monthly' FROM person;
-- Bill 1nn is the semester one, 2nn the one for January 2027.
INSERT INTO payments (id, org_id, member_id, payment_item_id, amount, due_date, notes, housing_assignment_id, rent_period, created_at)
SELECT ('a2987000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'a2980000-0000-0000-0000-000000000000', ('a2982000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
  'a2985000-0000-0000-0000-000000000001', amount, greatest(term, coalesce(move_in, term)), 'Rent: Room 1 · ' || label, ('a2986000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid, 'term:' || term, made
FROM person;
INSERT INTO payments (id, org_id, member_id, payment_item_id, amount, due_date, notes, housing_assignment_id, rent_period, created_at)
SELECT ('a2987000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid, 'a2980000-0000-0000-0000-000000000000', ('a2982000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid,
  'a2985000-0000-0000-0000-000000000001', 600, '2027-01-01', 'Rent: Room 2 · January 2027', ('a2986000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'))::uuid, '2027-01', '2026-12-20 12:00+00'
FROM person WHERE n IN (1, 2);
DELETE FROM housing_assignments WHERE id = 'a2986000-0000-0000-0000-000000000112';
INSERT INTO audit_logs (org_id, action, metadata, created_at)
SELECT DISTINCT 'a2980000-0000-0000-0000-000000000000'::uuid, 'housing_rent_charges_created',
  jsonb_build_object('created', 1, 'term', jsonb_build_object('start', term, 'end', term_end, 'label', label)), made + interval '3 seconds'
FROM person WHERE term_end IS NOT NULL;
INSERT INTO audit_logs (org_id, action, metadata, created_at) VALUES
  ('a2980000-0000-0000-0000-000000000000', 'housing_rent_charges_created', '{"created": 1, "term": {"start": "2026-12-09", "end": "2027-01-31", "label": "Break"}}', '2026-12-09 12:00:40+00'),
  -- Runs that say nothing about these bills: much later, and one that made nothing.
  ('a2980000-0000-0000-0000-000000000000', 'housing_rent_charges_created', '{"created": 4, "term": {"start": "2026-12-05", "end": "2027-11-30", "label": "Winter and spring"}}', '2027-01-20 12:00+00'),
  ('a2980000-0000-0000-0000-000000000000', 'housing_rent_charges_created', '{"created": 0, "term": {"start": "2026-12-01", "end": "2027-08-31", "label": "Winter only"}}', '2026-12-03 12:00:30+00');

-- The months on a person's semester bill, and who holds each of their months.
-- They name things that 288 and 296 have yet to make, so they are not checked until used.
SET LOCAL check_function_bodies = off;
CREATE FUNCTION pg_temp.covers(n int) RETURNS text LANGUAGE sql AS $$
  SELECT array_to_string(rent_months, ' ') FROM payments WHERE id = ('a2987000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid;
$$;
CREATE FUNCTION pg_temp.holds(n int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(month, 2) || '=' || substr(right(payment_id::text, 3), 1, 1), ' ' ORDER BY month), '')
  FROM housing_rent_months WHERE member_id = ('a2982000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid;
$$;
CREATE FUNCTION pg_temp.waits(n int) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN confirmed_at IS NULL THEN reason ELSE 'confirmed' END FROM housing_rent_checks WHERE payment_id = ('a2987000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid;
$$;

SET LOCAL check_function_bodies = on;

-- ── The real upgrade ─────────────────────────────────────────
SELECT is(pg_temp.run_migrations(288, 288), 1, 'migration 288 runs on the old bills');
SELECT is(pg_temp.covers(1), '2026-12', 'it counts December to May as December');
SELECT is(pg_temp.holds(1), '01=2 12=1', 'and January is held by the other bill');
SELECT is(pg_temp.covers(6), '', 'a late move-in is counted for nothing');
SELECT cmp_ok(pg_temp.run_migrations(289, 296), '>=', 2, 'then every migration up to 296 runs');

SELECT is(pg_temp.covers(n), '2026-12 2027-01 2027-02 2027-03 2027-04 2027-05', format('person %s: December to May is on the bill, January too', n)) FROM generate_series(1, 3) n;
SELECT is(pg_temp.holds(1), '01=2 02=1 03=1 04=1 05=1 12=1', 'January keeps its one holder');
SELECT is((SELECT count(*) FROM payments WHERE member_id = 'a2982000-0000-0000-0000-000000000001' AND '2027-01' = ANY (rent_months)), 2::bigint, 'and is on both bills');
SELECT is(pg_temp.covers(5), '2026-12 2027-01 2027-02', 'a bill follows its own run, not a longer one with the same first day');
SELECT is(pg_temp.covers(6), '2027-06 2027-07 2027-08', 'a late move-in covers the months lived in');
SELECT is(pg_temp.waits(n), 'confirmed', format('person %s: the records agree', n)) FROM unnest(ARRAY[1, 2, 3, 5, 6, 10]) n;

SELECT is(pg_temp.waits(n), why, format('person %s waits: %s', n, why)) FROM (VALUES
  (4, 'The amount does not match the price and the months.'),
  (7, 'The run that made this charge is not in the log.'),
  (8, 'The run that made this charge is not in the log.'),
  (9, 'Runs that could have made this charge ended on different days.'),
  (11, 'It is counted for more months than the records show.'),
  (12, 'The stay this charge was for is gone.')) AS v(n, why);
SELECT is(pg_temp.covers(n), months, format('person %s: nothing is guessed', n)) FROM (VALUES
  (4, '2026-12'), (7, ''), (8, '2026-12'), (9, '2026-12'), (10, '2027-01 2027-02 2027-03 2027-04 2027-05'), (11, '2027-01 2027-02 2027-03 2027-04 2027-05'),
  (12, '2027-01 2027-02 2027-03 2027-04 2027-05')) AS v(n, months);

-- ── Deleting either bill ─────────────────────────────────────
CREATE FUNCTION pg_temp.charge(n int, p_month text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO payments (org_id, member_id, amount, rent_period) VALUES (%L, %L, 600, %L)', 'a2980000-0000-0000-0000-000000000000', 'a2982000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'), p_month);
$$;
DELETE FROM payments WHERE id = 'a2987000-0000-0000-0000-000000000201';
SELECT is(pg_temp.holds(1), '01=1 02=1 03=1 04=1 05=1 12=1', 'without the January bill, the long bill holds January');
SELECT throws_ok(pg_temp.charge(1, '2027-01'), '23505', NULL, 'so January can''t be billed again');
DELETE FROM payments WHERE id = 'a2987000-0000-0000-0000-000000000102';
SELECT is(pg_temp.holds(2), '01=2', 'without the long bill, January stays with its own');
SELECT throws_ok(pg_temp.charge(2, '2027-01'), '23505', NULL, 'and can''t be billed again');
SELECT lives_ok(pg_temp.charge(2, '2027-02'), 'while February can');

-- ── Bills that wait for a person ─────────────────────────────
CREATE FUNCTION pg_temp.post(n int, p_month text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.post_housing_rent('a2980000-0000-0000-0000-000000000000', 'a2985000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object(
    'member_id', 'a2982000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'), 'assignment_id', 'a2986000-0000-0000-0000-0000000002' || lpad(n::text, 2, '0'),
    'period', p_month, 'months', ARRAY[p_month], 'amount', 600, 'due_date', p_month || '-01')));
$$;
SET LOCAL ROLE service_role;
SELECT is(pg_temp.post(7, '2027-06'), '{"created": 0, "skipped": 0, "changed": 1}', 'no rent is posted for a month the old bill may cover');
SELECT is(pg_temp.post(7, '2028-01'), '{"created": 1, "skipped": 0, "changed": 0}', 'a month it can''t cover is posted');
SELECT is(pg_temp.post(10, '2027-06'), '{"created": 1, "skipped": 0, "changed": 0}', 'and so is one for a member whose bill is confirmed');
SELECT throws_ok($$SELECT confirm_rent_months('a2987000-0000-0000-0000-000000000107', '{}')$$, '23514', NULL, 'a bill can''t be confirmed for no months');
SELECT throws_ok($$SELECT confirm_rent_months('a2987000-0000-0000-0000-000000000107', '{2028-01}')$$, '23514', NULL, 'or for one outside its term');
SELECT lives_ok($$SELECT confirm_rent_months('a2987000-0000-0000-0000-000000000107', '{2027-08,2027-06,2027-07}')$$, 'a person confirms June to August');
SELECT is(pg_temp.post(7, '2027-06'), '{"created": 0, "skipped": 1, "changed": 0}', 'June is billed already');
SELECT is(pg_temp.post(7, '2027-09'), '{"created": 1, "skipped": 0, "changed": 0}', 'and September can be posted');
-- A month another bill holds goes on both, with one holder.
RESET ROLE;
SELECT lives_ok(pg_temp.charge(8, '2027-01'), 'an officer billed January by hand');
SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT confirm_rent_months('a2987000-0000-0000-0000-000000000108', '{2026-12,2027-01,2027-02}')$$, 'the old bill turns out to cover January as well');
RESET ROLE;
SELECT is(pg_temp.covers(8), '2026-12 2027-01 2027-02', 'it is on the old bill');
SELECT is((SELECT count(*) FROM housing_rent_months WHERE member_id = 'a2982000-0000-0000-0000-000000000008' AND month = '2027-01' AND payment_id <> 'a2987000-0000-0000-0000-000000000108'), 1::bigint, 'and still held by the other');
-- Deleting a bill that waits frees the member.
DELETE FROM payments WHERE id = 'a2987000-0000-0000-0000-000000000109';
SET LOCAL ROLE service_role;
SELECT is(pg_temp.post(9, '2027-01'), '{"created": 1, "skipped": 0, "changed": 0}', 'with the old bill deleted, rent is posted again');
SET LOCAL ROLE authenticated;
SELECT throws_ok('SELECT 1 FROM housing_rent_checks', '42501', NULL, 'nobody signed in reads the list');
SELECT throws_ok($$SELECT confirm_rent_months('a2987000-0000-0000-0000-000000000111', '{2027-01}')$$, '42501', NULL, 'or confirms a bill');
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT 1 FROM housing_rent_checks', '42501', NULL, 'nor signed out');
SELECT throws_ok($$SELECT confirm_rent_months('a2987000-0000-0000-0000-000000000111', '{2027-01}')$$, '42501', NULL, 'nor confirms');
RESET ROLE;

-- ── Running 296 again changes nothing ────────────────────────
CREATE TEMP TABLE before_again AS SELECT id, rent_months FROM payments WHERE org_id = 'a2980000-0000-0000-0000-000000000000';
CREATE TEMP TABLE checks_before AS SELECT * FROM housing_rent_checks;
SELECT is(pg_temp.run_migrations(296, 296), 1, '296 runs twice');
SELECT is_empty($$SELECT id, rent_months FROM payments WHERE org_id = 'a2980000-0000-0000-0000-000000000000' EXCEPT SELECT id, rent_months FROM before_again$$, 'the bills are the same');
SELECT is_empty('SELECT * FROM housing_rent_checks EXCEPT SELECT * FROM checks_before', 'and so is the list');

SELECT * FROM finish();
ROLLBACK;
