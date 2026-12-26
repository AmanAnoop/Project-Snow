-- Dues schedule (migration 227): which day a monthly charge bills, what a late
-- run does, and what happens when two runs start in the same second.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- Two more real connections for the last section. The address is the server's
-- own, which asks for a password as dblink requires. Local and CI databases only.
-- Clean up first, in case an earlier run stopped halfway, and never wait long.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a1_run_one', 'a1_run_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.payments WHERE org_id = 'a1500000-0000-0000-0000-000000000009';
  DELETE FROM public.organizations WHERE id = 'a1500000-0000-0000-0000-000000000009';
$$::text AS sql;
SELECT extensions.dblink_exec('a1_run_one', sql) FROM cleanup;

INSERT INTO public.organizations (id, name, type, invite_code, join_slug, timezone) VALUES
  ('a1500000-0000-0000-0000-000000000001', 'Dues New York', 'fraternity', 'A1DUESNY', 'a1-dues-ny', 'America/New_York');
INSERT INTO public.member_profiles (id, org_id, full_name, email, membership_status) VALUES
  ('a1510000-0000-0000-0000-000000000001', 'a1500000-0000-0000-0000-000000000001', 'Active', 'a1-active@test.local', 'active'),
  ('a1510000-0000-0000-0000-000000000002', 'a1500000-0000-0000-0000-000000000001', 'New', 'a1-new@test.local', 'new_member'),
  ('a1510000-0000-0000-0000-000000000003', 'a1500000-0000-0000-0000-000000000001', 'Alum', 'a1-alum@test.local', 'alumni');

-- Runs the job once a day at 9 am chapter time and returns the days that billed.
CREATE FUNCTION pg_temp.billed_days(p_item uuid, p_from date, p_to date) RETURNS date[]
LANGUAGE plpgsql AS $$
DECLARE d date; days date[] := '{}';
BEGIN
  FOR d IN SELECT generate_series(p_from, p_to, interval '1 day')::date LOOP
    IF public.post_recurring_dues(p_item, (d + time '09:00') AT TIME ZONE 'America/New_York') > 0 THEN days := days || d; END IF;
  END LOOP;
  RETURN days;
END $$;
CREATE FUNCTION pg_temp.monthly(p_id uuid, p_created timestamptz) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.payment_items (id, org_id, title, amount, recurring, recurring_interval, created_at)
  VALUES (p_id, 'a1500000-0000-0000-0000-000000000001', 'Monthly', 50, true, 'monthly', p_created);
$$;

-- ── Same day every month ─────────────────────────────────────
SELECT pg_temp.monthly('a1520000-0000-0000-0000-000000000001', '2026-08-20 14:00+00');
SELECT is(pg_temp.billed_days('a1520000-0000-0000-0000-000000000001', '2026-08-20', '2026-12-31'),
  ARRAY['2026-09-20','2026-10-20','2026-11-20','2026-12-20']::date[], 'a charge made August 20 bills on the 20th of each month');
SELECT is((SELECT count(*)::integer FROM public.payments WHERE payment_item_id = 'a1520000-0000-0000-0000-000000000001'), 8,
  'each cycle bills active and new members once, and no alumni');

-- ── Month ends and February ──────────────────────────────────
SELECT pg_temp.monthly('a1520000-0000-0000-0000-000000000002', '2026-12-31 14:00+00');
SELECT is(pg_temp.billed_days('a1520000-0000-0000-0000-000000000002', '2027-01-01', '2027-05-31'),
  ARRAY['2027-01-31','2027-02-28','2027-03-31','2027-04-30','2027-05-31']::date[], 'a charge made on the 31st bills on the last day of shorter months');
SELECT pg_temp.monthly('a1520000-0000-0000-0000-000000000003', '2027-12-30 14:00+00');
SELECT is(pg_temp.billed_days('a1520000-0000-0000-0000-000000000003', '2028-01-01', '2028-03-31'),
  ARRAY['2028-01-30','2028-02-29','2028-03-30']::date[], 'February 29 is used in a leap year');

-- ── Daylight saving: the billing day starts at the chapter's midnight ──
SELECT pg_temp.monthly('a1520000-0000-0000-0000-000000000004', '2027-02-14 14:00+00');
SELECT is(public.post_recurring_dues('a1520000-0000-0000-0000-000000000004', '2027-03-14 04:59:59+00'), 0, 'clocks go forward: 11:59 pm the day before does not bill');
SELECT is(public.post_recurring_dues('a1520000-0000-0000-0000-000000000004', '2027-03-14 05:00:00+00'), 2, 'clocks go forward: midnight bills');
SELECT is(public.post_recurring_dues('a1520000-0000-0000-0000-000000000004', '2027-03-15 03:59:59+00'), 0, 'the 23-hour day bills once');
SELECT is(public.post_recurring_dues('a1520000-0000-0000-0000-000000000004', '2027-04-14 03:59:59+00'), 0, 'in summer time, 11:59 pm the day before does not bill');
SELECT is(public.post_recurring_dues('a1520000-0000-0000-0000-000000000004', '2027-04-14 04:00:00+00'), 2, 'in summer time, midnight bills');
SELECT pg_temp.monthly('a1520000-0000-0000-0000-000000000005', '2027-10-07 14:00+00');
SELECT is(public.post_recurring_dues('a1520000-0000-0000-0000-000000000005', '2027-11-07 03:59:59+00'), 0, 'clocks go back: 11:59 pm the day before does not bill');
SELECT is(public.post_recurring_dues('a1520000-0000-0000-0000-000000000005', '2027-11-07 04:00:00+00'), 2, 'clocks go back: midnight bills');
SELECT is(public.post_recurring_dues('a1520000-0000-0000-0000-000000000005', '2027-11-08 04:59:59+00'), 0, 'the 25-hour day bills once');

-- ── A late run ───────────────────────────────────────────────
SELECT pg_temp.monthly('a1520000-0000-0000-0000-000000000006', '2026-08-20 14:00+00');
SELECT is(pg_temp.billed_days('a1520000-0000-0000-0000-000000000006', '2026-11-02', '2026-11-30'),
  ARRAY['2026-11-02','2026-11-20']::date[], 'after an outage one charge is posted, and the 20th stays the billing day');
SELECT is((SELECT array_agg(DISTINCT due_date ORDER BY due_date) FROM public.payments WHERE payment_item_id = 'a1520000-0000-0000-0000-000000000006'),
  ARRAY['2026-12-02','2026-12-20']::date[], 'members get 30 days from the day the charge is posted');

INSERT INTO public.payments (id, org_id, member_id, amount, due_date, status) VALUES
  ('a1530000-0000-0000-0000-000000000001', 'a1500000-0000-0000-0000-000000000001', 'a1510000-0000-0000-0000-000000000001', 10, '1999-02-28', 'pending'),
  ('a1530000-0000-0000-0000-000000000002', 'a1500000-0000-0000-0000-000000000001', 'a1510000-0000-0000-0000-000000000001', 10, '1999-03-01', 'pending'),
  ('a1530000-0000-0000-0000-000000000003', 'a1500000-0000-0000-0000-000000000001', 'a1510000-0000-0000-0000-000000000001', 10, NULL, 'pending');
SELECT is((SELECT marked FROM public.mark_overdue_dues_batch('1999-02-28')), 0, 'a charge is not overdue on its due date');
SELECT is((SELECT marked FROM public.mark_overdue_dues_batch('1999-03-01')), 1, 'a charge due February 28 is overdue on March 1');
SELECT is((SELECT marked FROM public.mark_overdue_dues_batch('1999-04-15')), 1, 'a late run still marks what is past due');
SELECT is((SELECT status::text FROM public.payments WHERE id = 'a1530000-0000-0000-0000-000000000003'), 'pending', 'a charge with no due date is never overdue');

-- ── Two runs at once ─────────────────────────────────────────
-- These rows are committed through the second connection and removed again below.
CREATE FUNCTION pg_temp.waits(p_conn text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  FOR i IN 1..50 LOOP
    IF EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = p_conn AND wait_event_type = 'Lock') THEN RETURN true; END IF;
    IF extensions.dblink_is_busy(p_conn) = 0 THEN RETURN false; END IF;
    PERFORM pg_sleep(0.1);
    PERFORM pg_stat_clear_snapshot();
  END LOOP;
  RETURN false;
END $$;
SELECT extensions.dblink_exec('a1_run_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug, timezone) VALUES
    ('a1500000-0000-0000-0000-000000000009', 'Dues two runs', 'fraternity', 'A1DUES2X', 'a1-dues-2x', 'America/New_York');
  INSERT INTO public.member_profiles (id, org_id, full_name, email, membership_status) VALUES
    ('a1510000-0000-0000-0000-000000000009', 'a1500000-0000-0000-0000-000000000009', 'Active', 'a1-two@test.local', 'active');
  INSERT INTO public.payment_items (id, org_id, title, amount, recurring, recurring_interval, created_at) VALUES
    ('a1520000-0000-0000-0000-000000000009', 'a1500000-0000-0000-0000-000000000009', 'Monthly', 50, true, 'monthly', '2026-08-20 14:00+00');
  INSERT INTO public.payments (id, org_id, member_id, amount, due_date, status) VALUES
    ('a1530000-0000-0000-0000-000000000009', 'a1500000-0000-0000-0000-000000000009', 'a1510000-0000-0000-0000-000000000009', 10, '1998-01-01', 'pending');
$$);
SELECT extensions.dblink_exec(c, 'SET ROLE service_role') FROM unnest(ARRAY['a1_run_one', 'a1_run_two']) AS c;

SELECT extensions.dblink_exec('a1_run_one', 'BEGIN');
SELECT is((SELECT n FROM extensions.dblink('a1_run_one', $$ SELECT public.post_recurring_dues('a1520000-0000-0000-0000-000000000009', '2026-09-20 14:00+00') $$) AS r(n integer)), 1,
  'the first run posts the charge');
SELECT extensions.dblink_send_query('a1_run_two', $$ SELECT public.post_recurring_dues('a1520000-0000-0000-0000-000000000009', '2026-09-20 14:00+00') $$);
SELECT ok(pg_temp.waits('a1_run_two'), 'a second run at the same time waits for the first');
SELECT extensions.dblink_exec('a1_run_one', 'COMMIT');
SELECT is((SELECT n FROM extensions.dblink_get_result('a1_run_two') AS r(n integer)), 0, 'then it finds nothing left to post');
SELECT * FROM extensions.dblink_get_result('a1_run_two') AS r(n integer);
SELECT is((SELECT count(*)::integer FROM public.payments WHERE payment_item_id = 'a1520000-0000-0000-0000-000000000009'), 1,
  'two runs at once bill a member once');

SELECT extensions.dblink_exec('a1_run_one', 'BEGIN');
SELECT is((SELECT n FROM extensions.dblink('a1_run_one', $$ SELECT marked FROM public.mark_overdue_dues_batch('1998-01-02') $$) AS r(n integer)), 1,
  'the first overdue run marks the charge');
SELECT extensions.dblink_exec('a1_run_two', $$ SET statement_timeout = '5s' $$);
SELECT is((SELECT n FROM extensions.dblink('a1_run_two', $$ SELECT marked FROM public.mark_overdue_dues_batch('1998-01-02') $$) AS r(n integer)), 0,
  'a second overdue run skips it without waiting');
SELECT extensions.dblink_exec('a1_run_one', 'COMMIT');
SELECT is((SELECT n FROM extensions.dblink('a1_run_two', $$ SELECT marked FROM public.mark_overdue_dues_batch('1998-01-02') $$) AS r(n integer)), 0,
  'and there is nothing to mark afterwards');

SELECT extensions.dblink_exec('a1_run_one', 'RESET ROLE');
SELECT extensions.dblink_exec('a1_run_one', sql) FROM cleanup;
SELECT is((SELECT count(*)::integer FROM public.organizations WHERE id = 'a1500000-0000-0000-0000-000000000009'), 0, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a1_run_one', 'a1_run_two']) AS c;

SELECT * FROM finish();
ROLLBACK;
