-- Monthly dues bill once a month, whatever date the earlier job left
-- (migration 245). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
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

-- ── Only the server runs it ──────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.post_recurring_dues('a2450000-0000-0000-0000-000000000001', now())$$, '42501', NULL, 'nobody signed in can post dues this way');
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT public.post_recurring_dues('a2450000-0000-0000-0000-000000000001', now())$$, '42501', NULL, 'nor signed out');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
