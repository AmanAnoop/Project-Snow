-- A charge is overdue once its due date has ended in the chapter's own time zone (migration 317). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES ('a3170000-0000-0000-0000-000000000001', 'p317-1@test.local'), ('a3170000-0000-0000-0000-000000000002', 'p317-2@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug, timezone) VALUES
  ('a317aaaa-0000-0000-0000-000000000000', 'Eastern', 'fraternity', 'A317ONE1', 'a317-one', 'America/New_York'),
  ('a317bbbb-0000-0000-0000-000000000000', 'Pacific', 'fraternity', 'A317TWO2', 'a317-two', 'America/Los_Angeles'),
  ('a317cccc-0000-0000-0000-000000000000', 'Far ahead', 'fraternity', 'A317CCC3', 'a317-three', 'Pacific/Kiritimati');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a317aaaa-0000-0000-0000-000000000000', 'a3170000-0000-0000-0000-000000000001', 'treasurer', 'active'), ('a317aaaa-0000-0000-0000-000000000000', 'a3170000-0000-0000-0000-000000000002', 'general_member', 'removed');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a3172000-0000-0000-0000-000000000001', 'a317aaaa-0000-0000-0000-000000000000', 'a3170000-0000-0000-0000-000000000001', 'East', 'east@p317.test'),
  ('a3172000-0000-0000-0000-000000000002', 'a317aaaa-0000-0000-0000-000000000000', 'a3170000-0000-0000-0000-000000000002', 'Left', 'left@p317.test');
-- Everyone's charge was due March 10, 1998 (winter time). In years this old, no other test's charges join in.
INSERT INTO payments (id, org_id, member_id, amount, paid_amount, due_date, status) VALUES
  ('a3174000-0000-0000-0000-000000000001', 'a317aaaa-0000-0000-0000-000000000000', 'a3172000-0000-0000-0000-000000000001', 10, 0, '1998-03-10', 'pending'),
  ('a3174000-0000-0000-0000-000000000002', 'a317bbbb-0000-0000-0000-000000000000', NULL, 10, 4, '1998-03-10', 'partial'),
  ('a3174000-0000-0000-0000-000000000003', 'a317cccc-0000-0000-0000-000000000000', NULL, 10, 0, '1998-03-10', 'pending'),
  ('a3174000-0000-0000-0000-000000000004', 'a317aaaa-0000-0000-0000-000000000000', 'a3172000-0000-0000-0000-000000000002', 10, 0, '1998-03-10', 'pending'),
  ('a3174000-0000-0000-0000-000000000005', 'a317aaaa-0000-0000-0000-000000000000', NULL, 10, 10, '1998-03-10', 'paid'),
  ('a3174000-0000-0000-0000-000000000006', 'a317aaaa-0000-0000-0000-000000000000', NULL, 10, 0, NULL, 'pending');
-- Which of the charges are overdue after a run at a moment.
CREATE FUNCTION pg_temp.after(p_at timestamptz) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM * FROM public.mark_overdue_charges(p_at);
  RETURN coalesce((SELECT string_agg(right(id::text, 1), ' ' ORDER BY id) FROM public.payments WHERE id::text LIKE 'a3174%' AND status = 'overdue'), 'none');
END;
$$;
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT is(pg_temp.after('1998-03-10 09:59:59+00'), 'none', 'on the due date nothing is overdue, even 14 hours ahead');
SELECT is(pg_temp.after('1998-03-10 10:00:00+00'), '3', 'midnight comes first 14 hours ahead');
SELECT is(pg_temp.after('1998-03-11 04:59:59+00'), '3', '11:59 pm on the due date in New York');
SELECT is((SELECT marked || ' ' || recipients FROM mark_overdue_charges('1998-03-11 05:00:00+00')), '2 [{"userId": "a3170000-0000-0000-0000-000000000001"}]', 'midnight in New York: both open charges, and only the person who still belongs hears');
SELECT is(pg_temp.after('1998-03-11 07:59:59+00'), '1 3 4', 'it is still the due date in Los Angeles');
SELECT is(pg_temp.after('1998-03-11 08:00:00+00'), '1 2 3 4', 'until midnight there; paid and undated charges never join');
SELECT is((SELECT marked FROM mark_overdue_charges('1998-03-11 08:00:00+00')), 0, 'running it again marks nothing');

-- The nightly status and the shared totals agree.
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"a3170000-0000-0000-0000-000000000001","role":"authenticated"}', true);
INSERT INTO payments (id, org_id, member_id, amount, due_date, status) VALUES
  ('a3174000-0000-0000-0000-000000000007', 'a317aaaa-0000-0000-0000-000000000000', 'a3172000-0000-0000-0000-000000000001', 10, org_today('a317aaaa-0000-0000-0000-000000000000'), 'pending'),
  ('a3174000-0000-0000-0000-000000000008', 'a317aaaa-0000-0000-0000-000000000000', 'a3172000-0000-0000-0000-000000000001', 10, org_today('a317aaaa-0000-0000-0000-000000000000') - 1, 'pending');
SELECT is((SELECT string_agg(right(id::text, 1) || '=' || is_overdue, ' ' ORDER BY id) FROM payment_balances WHERE id IN ('a3174000-0000-0000-0000-000000000007', 'a3174000-0000-0000-0000-000000000008')), '7=false 8=true', 'the totals call today''s charge due and yesterday''s overdue');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
SELECT * FROM mark_overdue_charges(now());
RESET ROLE;
SELECT is((SELECT string_agg(right(id::text, 1) || '=' || status, ' ' ORDER BY id) FROM payments WHERE id IN ('a3174000-0000-0000-0000-000000000007', 'a3174000-0000-0000-0000-000000000008')), '7=pending 8=overdue', 'and the nightly run says the same');

-- The task to check a card payment is due two days from the chapter's own today.
SELECT is(report_payment_mismatch('a317cccc-0000-0000-0000-000000000000', 'p317', '{}'::text), true, 'a new mismatch opens a task');
SELECT is((SELECT due_date FROM tasks WHERE org_id = 'a317cccc-0000-0000-0000-000000000000'), org_today('a317cccc-0000-0000-0000-000000000000') + 2, 'due in the chapter''s own days');

SELECT set_config('request.jwt.claims', '{"sub":"a3170000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok('SELECT * FROM mark_overdue_charges(now())', '42501', NULL, 'a treasurer can''t run the job');
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT * FROM mark_overdue_charges(now())', '42501', NULL, 'nor someone signed out');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
