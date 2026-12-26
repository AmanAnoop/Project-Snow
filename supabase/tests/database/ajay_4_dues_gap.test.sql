-- Monthly dues bill once a month, whatever date the earlier job left
-- (migration 274). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO public.organizations (id, name, type, invite_code, join_slug, timezone) VALUES
  ('a2450000-0000-0000-0000-000000000001', 'Dues gap', 'fraternity', 'A4DUESG1', 'a4-dues-gap', 'America/New_York');
INSERT INTO public.member_profiles (id, org_id, full_name, email, membership_status) VALUES
  ('a2451000-0000-0000-0000-000000000001', 'a2450000-0000-0000-0000-000000000001', 'Active', 'a4-active@test.local', 'active');

CREATE FUNCTION pg_temp.item(p_interval text, p_created date, p_last date) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.payment_items (org_id, title, amount, recurring, recurring_interval, created_at, last_recurring_at)
  VALUES ('a2450000-0000-0000-0000-000000000001', 'Dues', 50, true, p_interval,
    (p_created + time '09:00') AT TIME ZONE 'America/New_York', (p_last + time '02:00') AT TIME ZONE 'America/New_York')
  RETURNING id;
$$;
-- Runs the job every day at 2 am chapter time and returns the days that billed.
CREATE FUNCTION pg_temp.billed_days(p_item uuid, p_from date, p_to date) RETURNS date[] LANGUAGE plpgsql AS $$
DECLARE d date; days date[] := '{}';
BEGIN
  FOR d IN SELECT generate_series(p_from, p_to, interval '1 day')::date LOOP
    IF public.post_recurring_dues(p_item, (d + time '02:00') AT TIME ZONE 'America/New_York') > 0 THEN days := days || d; END IF;
  END LOOP;
  RETURN days;
END $$;

-- ── The dates from the review ────────────────────────────────
SELECT is(pg_temp.billed_days(pg_temp.item('monthly', '2026-08-28', '2026-12-27'), '2026-12-28', '2027-02-28'),
  ARRAY['2027-01-28', '2027-02-28']::date[], 'last billed December 27: nothing on the 28th, then once a month');
SELECT is(pg_temp.billed_days(pg_temp.item('monthly', '2026-08-28', '2026-11-27'), '2026-11-28', '2027-01-31'),
  ARRAY['2026-12-28', '2027-01-28']::date[], 'last billed November 27: next on December 28');
SELECT is(pg_temp.billed_days(pg_temp.item('monthly', '2026-08-28', '2026-11-28'), '2026-11-28', '2026-12-31'),
  ARRAY['2026-12-28']::date[], 'last billed on the day itself');
SELECT is(pg_temp.billed_days(pg_temp.item('monthly', '2026-08-28', '2026-12-02'), '2026-12-02', '2027-01-31'),
  ARRAY['2026-12-28', '2027-01-28']::date[], 'last billed a few days after it: the next month is not skipped');
SELECT is(pg_temp.billed_days(pg_temp.item('monthly', '2026-08-31', '2027-02-25'), '2027-02-26', '2027-04-30'),
  ARRAY['2027-03-31', '2027-04-30']::date[], 'month ends and February');
SELECT is(pg_temp.billed_days(pg_temp.item('monthly', '2026-08-01', '2026-11-29'), '2026-11-30', '2027-01-31'),
  ARRAY['2027-01-01']::date[], 'a last bill at the end of November covers December 1');

-- ── Every date the earlier job could leave ───────────────────
-- For each billing day and each possible last bill, a year of daily runs.
CREATE TEMP TABLE runs AS
SELECT anchor, last_bill, pg_temp.billed_days(pg_temp.item('monthly', '2026-01-01'::date + anchor - 1, last_bill), last_bill, last_bill + 100) AS days
FROM (VALUES (1), (5), (15), (28), (31)) AS a(anchor),
  LATERAL (SELECT '2026-09-01'::date + g AS last_bill FROM generate_series(0, 60, 3) g) AS l;
SELECT is((SELECT count(*) FROM runs WHERE days[1] - last_bill < 15), 0::bigint, 'no last bill is followed by another within 15 days');
SELECT is((SELECT count(*) FROM runs WHERE days[1] - last_bill > 46), 0::bigint, 'and no month is skipped');
SELECT is((SELECT count(*) FROM runs r, generate_series(2, cardinality(r.days)) i WHERE r.days[i] - r.days[i - 1] NOT BETWEEN 28 AND 31), 0::bigint,
  'after that it bills once a month');

-- ── Not billed for months ────────────────────────────────────
SELECT is(pg_temp.billed_days(pg_temp.item('monthly', '2026-01-20', '2026-05-20'), '2026-11-02', '2026-12-31'),
  ARRAY['2026-11-02', '2026-11-20', '2026-12-20']::date[], 'the first run posts one charge for the latest month, not the ones it missed');
SELECT is(pg_temp.billed_days(pg_temp.item('weekly', '2026-01-20', '2026-05-20'), '2026-11-02', '2026-11-10'),
  ARRAY['2026-11-02', '2026-11-09']::date[], 'weekly dues restart with one charge too');
SELECT is(pg_temp.billed_days(pg_temp.item('semesterly', '2025-01-20', '2025-05-20'), '2026-11-02', '2026-12-31'),
  ARRAY['2026-11-02']::date[], 'so do semester dues');

-- ── Late runs ────────────────────────────────────────────────
-- 'posted day > scheduled day it was for', for each charge.
CREATE FUNCTION pg_temp.bills(p_item uuid, p_from date, p_to date) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE d date; bills text[] := '{}';
BEGIN
  FOR d IN SELECT generate_series(p_from, p_to, interval '1 day')::date LOOP
    IF public.post_recurring_dues(p_item, (d + time '02:00') AT TIME ZONE 'America/New_York') > 0 THEN
      bills := bills || (d || ' > ' || (SELECT (last_recurring_at AT TIME ZONE 'America/New_York')::date FROM public.payment_items WHERE id = p_item));
    END IF;
  END LOOP;
  RETURN bills;
END $$;
SELECT is(pg_temp.bills(pg_temp.item('monthly', '2026-01-20', '2026-09-20'), '2026-10-20', '2026-12-31'),
  ARRAY['2026-10-20 > 2026-10-20', '2026-11-20 > 2026-11-20', '2026-12-20 > 2026-12-20'], 'on time');
SELECT is(pg_temp.bills(pg_temp.item('monthly', '2026-01-20', '2026-09-20'), '2026-10-21', '2026-12-31'),
  ARRAY['2026-10-21 > 2026-10-20', '2026-11-20 > 2026-11-20', '2026-12-20 > 2026-12-20'], 'one day late: the next month is on its usual day');
SELECT is(pg_temp.bills(pg_temp.item('monthly', '2026-01-20', '2026-09-20'), '2026-11-18', '2027-01-31'),
  ARRAY['2026-11-18 > 2026-10-20', '2026-12-03 > 2026-11-20', '2026-12-20 > 2026-12-20', '2027-01-20 > 2027-01-20'], '29 days late: November waits 15 days, then the usual day returns');
SELECT is(pg_temp.bills(pg_temp.item('monthly', '2026-01-20', '2026-05-20'), '2026-11-19', '2027-01-31'),
  ARRAY['2026-11-19 > 2026-10-20', '2026-12-04 > 2026-11-20', '2026-12-20 > 2026-12-20', '2027-01-20 > 2027-01-20'], 'the date from the review: November 20 does not follow November 19');
SELECT is(pg_temp.bills(pg_temp.item('monthly', '2026-01-20', '2026-09-20'), '2026-12-22', '2027-02-28'),
  ARRAY['2026-12-22 > 2026-12-20', '2027-01-20 > 2027-01-20', '2027-02-20 > 2027-02-20'], 'two months late: one charge, and the missed months are never billed');
SELECT is(pg_temp.bills(pg_temp.item('monthly', '2026-08-31', '2026-11-30'), '2027-01-30', '2027-04-30'),
  ARRAY['2027-01-30 > 2026-12-31', '2027-02-14 > 2027-01-31', '2027-03-01 > 2027-02-28', '2027-03-31 > 2027-03-31', '2027-04-30 > 2027-04-30'], 'month ends and February');

-- Every billing day above, with the job starting again after 0 to 70 days.
CREATE TEMP TABLE late_runs AS
SELECT anchor, late, pg_temp.bills(pg_temp.item('monthly', '2026-01-01'::date + anchor - 1, '2026-11-01'::date + anchor - 1),
  '2026-12-01'::date + late, '2026-12-01'::date + late + 95) AS bills
FROM (VALUES (1), (15), (28), (30)) AS a(anchor), generate_series(0, 70, 5) late;
CREATE TEMP TABLE late_bills AS
SELECT anchor, late, n, split_part(bill, ' > ', 1)::date AS posted, split_part(bill, ' > ', 2)::date AS scheduled
FROM late_runs, unnest(bills) WITH ORDINALITY AS b(bill, n);
SELECT is((SELECT count(*) FROM late_bills a JOIN late_bills b USING (anchor, late) WHERE b.n = a.n + 1 AND b.posted - a.posted < 15), 0::bigint, 'never two charges within 15 days');
SELECT is((SELECT count(*) FROM late_bills a JOIN late_bills b USING (anchor, late) WHERE b.n = a.n + 1 AND b.scheduled - a.scheduled NOT BETWEEN 28 AND 31), 0::bigint, 'never two for the same month, and none skipped once the job runs again');
SELECT is((SELECT count(*) FROM late_bills WHERE n > 1 AND posted - scheduled > 14), 0::bigint, 'and a waiting month is posted within 14 days of its day');
SELECT is((SELECT count(DISTINCT (anchor, late)) FROM late_bills), 60::bigint, 'every combination billed');

-- ── Two late runs at once ────────────────────────────────────
-- Two real connections, as in aman_1_dues_schedule. Their rows are committed
-- and removed again. Local and CI databases only.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a4_run_one', 'a4_run_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.payments WHERE org_id = 'a2450000-0000-0000-0000-000000000009';
  DELETE FROM public.organizations WHERE id = 'a2450000-0000-0000-0000-000000000009';
$$::text AS sql;
SELECT extensions.dblink_exec('a4_run_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a4_run_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug, timezone) VALUES
    ('a2450000-0000-0000-0000-000000000009', 'Late twice', 'fraternity', 'A4LATE2X', 'a4-late-2x', 'America/New_York');
  INSERT INTO public.member_profiles (id, org_id, full_name, email, membership_status) VALUES
    ('a2451000-0000-0000-0000-000000000009', 'a2450000-0000-0000-0000-000000000009', 'Active', 'a4-two@test.local', 'active');
  INSERT INTO public.payment_items (id, org_id, title, amount, recurring, recurring_interval, created_at, last_recurring_at) VALUES
    ('a2452000-0000-0000-0000-000000000009', 'a2450000-0000-0000-0000-000000000009', 'Monthly', 50, true, 'monthly', '2026-01-20 14:00+00', '2026-05-20 14:00+00');
$$);
-- The first run is late on November 19. The second starts before it finishes, just after midnight on the 20th.
SELECT extensions.dblink_exec('a4_run_one', 'BEGIN');
SELECT is((SELECT n FROM extensions.dblink('a4_run_one', $$ SELECT public.post_recurring_dues('a2452000-0000-0000-0000-000000000009', '2026-11-20 04:59+00') $$) AS r(n integer)), 1, 'the first late run posts one charge');
SELECT extensions.dblink_send_query('a4_run_two', $$ SELECT public.post_recurring_dues('a2452000-0000-0000-0000-000000000009', '2026-11-20 05:01+00') $$);
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a4_run_two'), 1, 'the second waits for it');
SELECT extensions.dblink_exec('a4_run_one', 'COMMIT');
SELECT is((SELECT n FROM extensions.dblink_get_result('a4_run_two') AS r(n integer)), 0, 'and posts nothing, though a new month has started');
SELECT * FROM extensions.dblink_get_result('a4_run_two') AS r(n integer);
SELECT is((SELECT count(*) FROM public.payments WHERE payment_item_id = 'a2452000-0000-0000-0000-000000000009'), 1::bigint, 'one charge in all');
SELECT extensions.dblink_exec('a4_run_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM public.organizations WHERE id = 'a2450000-0000-0000-0000-000000000009'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a4_run_one', 'a4_run_two']) AS c;

-- ── Only the server runs it ──────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.post_recurring_dues('a2450000-0000-0000-0000-000000000001', now())$$, '42501', NULL, 'nobody signed in can post dues this way');
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT public.post_recurring_dues('a2450000-0000-0000-0000-000000000001', now())$$, '42501', NULL, 'nor signed out');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
