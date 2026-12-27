BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users(id, email) VALUES ('06000000-0000-0000-0000-000000000001', 'jobs06@test.local');
INSERT INTO public.organizations(id, name, type, invite_code, join_slug, timezone)
VALUES ('06000000-0000-0000-0000-000000000002', 'Jobs fixture', 'club_sports', 'JOBSTEST06', 'jobs06-fixture', 'America/Los_Angeles');
INSERT INTO public.org_members(org_id, user_id, role, status)
VALUES ('06000000-0000-0000-0000-000000000002', '06000000-0000-0000-0000-000000000001', 'owner', 'active');
INSERT INTO public.member_profiles(id, org_id, user_id, full_name, email, membership_status)
VALUES ('06000000-0000-0000-0000-000000000003', '06000000-0000-0000-0000-000000000002',
  '06000000-0000-0000-0000-000000000001', 'Jobs fixture', 'jobs06@test.local', 'active');
INSERT INTO public.payment_items(id, org_id, title, amount, recurring, recurring_interval, created_at)
VALUES ('06000000-0000-0000-0000-000000000004', '06000000-0000-0000-0000-000000000002',
  'Monthly dues fixture', 25, true, 'monthly', '2026-01-31 20:00:00+00');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"06000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok('SELECT * FROM public.scheduled_job_runs', '42501', NULL, 'chapter owner cannot read platform errors');
SELECT throws_ok('SELECT * FROM public.scheduled_job_alerts', '42501', NULL, 'chapter owner cannot read platform alerts');
SELECT throws_ok('SELECT * FROM public.platform_impersonation_sessions', '42501', NULL, 'chapter owner cannot read support sessions');
SELECT throws_ok($$ SELECT public.clone_completed_tasks() $$, '42501', NULL, 'chapter owner cannot run the scheduled job directly');
SELECT throws_ok($$ SELECT public.mark_overdue_dues_batch('2026-03-10') $$, '42501', NULL, 'chapter owner cannot update dues through the batch function');
RESET ROLE;

SELECT ok(NOT public.record_scheduled_job_alert('fixture-job-06', now() - interval '1 hour'),
  'a new deployment waits before opening alerts');
UPDATE public.scheduled_job_monitoring SET started_at = now() - interval '2 hours' WHERE job = 'fixture-job-06';
SELECT ok(public.record_scheduled_job_alert('fixture-job-06', now() - interval '1 hour'), 'a missed job opens an alert');
SELECT ok(public.record_scheduled_job_alert('fixture-job-06', now() - interval '1 hour'), 'a second check sees the same alert');
SELECT is((SELECT count(*)::integer FROM public.scheduled_job_alerts WHERE job = 'fixture-job-06' AND resolved_at IS NULL),
  1, 'there is only one open alert');
INSERT INTO public.scheduled_job_runs(job, finished_at, outcome) VALUES ('fixture-job-06', now(), 'completed');
SELECT ok(NOT public.record_scheduled_job_alert('fixture-job-06', now() - interval '1 hour'), 'recovery clears the alert');

SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000004', '2026-02-28 07:59:59+00'), 0, 'UTC midnight does not begin the chapter billing day');
SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000004', '2026-02-28 08:00:00+00'), 1, 'January 31 bills on February 28');
SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000004', '2026-02-28 09:00:00+00'), 0, 'February replay is a no-op');
SELECT is((SELECT due_date FROM public.payments WHERE payment_item_id = '06000000-0000-0000-0000-000000000004'), DATE '2026-03-30', 'term uses chapter dates');
SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000004', '2026-03-30 20:00:00+00'), 0, 'February clamping does not drift the March bill');
SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000004', '2026-03-31 20:00:00+00'), 1, 'March bills on the original day');

INSERT INTO public.payment_items (id, org_id, title, amount, recurring, recurring_interval, created_at)
VALUES
  ('06000000-0000-0000-0000-000000000005', '06000000-0000-0000-0000-000000000002', 'Late first-of-month dues', 25, true, 'monthly', '2026-09-01 20:00:00+00'),
  ('06000000-0000-0000-0000-000000000006', '06000000-0000-0000-0000-000000000002', 'Late month-end dues', 25, true, 'monthly', '2026-01-31 20:00:00+00');
SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000005', '2026-12-22 20:00:00+00'), 1, 'a long outage posts just the latest eligible charge');
SELECT is((SELECT (last_recurring_at AT TIME ZONE 'America/Los_Angeles')::date FROM public.payment_items
  WHERE id = '06000000-0000-0000-0000-000000000005'), DATE '2026-12-01', 'a December 22 run posts the December 1 cycle');
SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000005', '2026-12-30 20:00:00+00'), 0, 'there is no second December charge');
SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000006', '2026-03-01 20:00:00+00'), 1, 'late February bill posts on March 1');
SELECT is((SELECT (last_recurring_at AT TIME ZONE 'America/Los_Angeles')::date FROM public.payment_items
  WHERE id = '06000000-0000-0000-0000-000000000006'), DATE '2026-02-28', 'March 1 run marks the February cycle');
SELECT is(public.post_recurring_dues('06000000-0000-0000-0000-000000000006', '2026-03-31 20:00:00+00'), 1, 'late February work does not skip the March charge');
SELECT is((SELECT count(*)::integer FROM pg_constraint
  WHERE conrelid = 'public.scheduled_job_notifications'::regclass AND contype = 'f' AND confdeltype = 'c'),
  2, 'reminder records cannot prevent account or chapter deletion');

SELECT ok(public.create_scheduled_job_notification('forms-due','cycle-06',
  '06000000-0000-0000-0000-000000000002','06000000-0000-0000-0000-000000000001',
  'form_missing','Form completion reminder',NULL,'/forms'), 'first reminder creates a notification');
SELECT ok(NOT public.create_scheduled_job_notification('forms-due','cycle-06',
  '06000000-0000-0000-0000-000000000002','06000000-0000-0000-0000-000000000001',
  'form_missing','Updated title',NULL,'/forms'), 'repeat reminder is skipped even if the title changes');

INSERT INTO public.payments(org_id, member_id, amount, due_date)
SELECT '06000000-0000-0000-0000-000000000002',
  CASE WHEN n = 1 THEN '06000000-0000-0000-0000-000000000003'::uuid END, 1, '2026-01-01'::date
FROM generate_series(1, 1001) AS n;
-- As the scheduled job runs it: signed in as the server, over every chapter's charges.
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
DO $$
DECLARE remaining integer;
BEGIN
  LOOP
    SELECT marked INTO remaining FROM public.mark_overdue_dues_batch('2026-01-02');
    EXIT WHEN remaining = 0;
  END LOOP;
END;
$$;
SELECT is((SELECT count(*)::integer FROM public.payments WHERE org_id = '06000000-0000-0000-0000-000000000002' AND status = 'overdue'), 1001, 'overdue processing crosses the API row cap');
SELECT is((SELECT marked FROM public.mark_overdue_dues_batch('2026-01-02')), 0, 'overdue replay is a no-op');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"06000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*)::integer FROM public.notifications
  WHERE org_id = '06000000-0000-0000-0000-000000000002' AND title = 'Payment overdue'),
  1, 'one status change yields one in-app reminder through the existing trigger');


INSERT INTO public.tasks(org_id, title, status, is_recurring, completed_at, due_date)
VALUES ('06000000-0000-0000-0000-000000000002', 'Recurring fixture', 'done', true, now() - interval '6 days', current_date - 6);
SELECT is(public.clone_completed_tasks(), 1, 'weekly job picks up work completed six days earlier');
SELECT is(public.clone_completed_tasks(), 0, 'weekly job replay leaves only one new task');

INSERT INTO public.platform_impersonation_sessions(admin_user_id, org_id, expires_at)
VALUES ('06000000-0000-0000-0000-000000000001','06000000-0000-0000-0000-000000000002', now() - interval '1 minute');
SELECT ok(public.end_impersonation_sessions() >= 1, 'the cleanup job ends expired support sessions');
SELECT is((SELECT count(*)::integer FROM public.audit_logs
  WHERE org_id = '06000000-0000-0000-0000-000000000002' AND action = 'platform_impersonate_stop'),
  1, 'support expiry has an audit entry');

SELECT * FROM finish();
ROLLBACK;
