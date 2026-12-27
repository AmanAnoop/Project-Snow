-- A scheduled job that fails or stops running reaches the platform's staff, once (migration 322). Run with: supabase test db
-- People: 1 and 2 staff, 3 staff whose email isn't confirmed, 4 a chapter owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email, email_confirmed_at)
SELECT ('a3220000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p322-' || g || '@test.local', CASE WHEN g <> 3 THEN now() END FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES ('a322aaaa-0000-0000-0000-000000000000', 'Jobs', 'fraternity', 'A322ONE1', 'a322-one');
INSERT INTO org_members (org_id, user_id, role, status) VALUES ('a322aaaa-0000-0000-0000-000000000000', 'a3220000-0000-0000-0000-000000000004', 'owner', 'active');
-- Alerts from other jobs in this database stay out of the way.
UPDATE scheduled_job_alerts SET told_at = now() WHERE told_at IS NULL;

CREATE FUNCTION pg_temp.ran(p_job text, p_outcome text, p_ago interval) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.scheduled_job_runs (job, started_at, finished_at, outcome, counts, error)
  VALUES (p_job, now() - p_ago, now() - p_ago, p_outcome, CASE p_outcome WHEN 'completed' THEN '{"reminded": 3}'::jsonb END, CASE p_outcome WHEN 'failed' THEN 'XX000: stopped' END);
$$;
-- What a run does at the end: looks at the job's alert, then tells staff. Answers how many notices each staff member has.
CREATE FUNCTION pg_temp.finish(p_job text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  SET LOCAL ROLE service_role;
  PERFORM public.record_scheduled_job_alert(p_job, now() - interval '25 hours');
  PERFORM * FROM public.announce_scheduled_job_alerts(ARRAY[' P322-1@test.local', 'p322-2@TEST.local', 'p322-3@test.local', 'nobody@test.local']);
  RESET ROLE;
  RETURN (SELECT string_agg((SELECT count(*) FROM public.notifications n WHERE n.user_id = u.id AND n.type = 'scheduled_job')::text, ' ' ORDER BY u.id)
    FROM auth.users u WHERE u.id::text LIKE 'a3220000%');
END;
$$;
CREATE FUNCTION pg_temp.alert(p_job text) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(reason || CASE WHEN resolved_at IS NULL THEN ' open' ELSE ' closed' END, ', ' ORDER BY opened_at, id), 'none') FROM public.scheduled_job_alerts WHERE job = p_job;
$$;

SELECT pg_temp.ran('job-322', 'completed', '20 hours');
SELECT is(pg_temp.finish('job-322'), '0 0 0 0', 'a job that works tells nobody');
SELECT pg_temp.ran('job-322', 'failed', '3 minutes');
SELECT is(pg_temp.finish('job-322'), '1 1 0 0', 'the first failure reaches both staff members, though yesterday''s run was fine');
SELECT is(pg_temp.alert('job-322'), 'failed open', 'with one open alert');
SELECT is((SELECT title || ': ' || body || ' ' || link FROM notifications WHERE user_id = 'a3220000-0000-0000-0000-000000000001'),
  'A scheduled job failed: job 322. Open Platform admin, then Operations, to see what happened. /platform-admin', 'the notice says which job and where to look');
SELECT pg_temp.ran('job-322', 'failed', '2 minutes');
SELECT is(pg_temp.finish('job-322'), '1 1 0 0', 'failing again adds no second notice');
SELECT pg_temp.ran('job-322', 'completed', '1 minute');
SELECT is(pg_temp.finish('job-322'), '1 1 0 0', 'nor does recovering');
SELECT is(pg_temp.alert('job-322'), 'failed closed', 'which closes the alert');
SELECT pg_temp.ran('job-322', 'failed', '0 minutes');
SELECT is(pg_temp.finish('job-322'), '1 1 0 0', 'a job that comes and goes isn''t told again within six hours');
UPDATE scheduled_job_alerts SET told_at = now() - interval '7 hours' WHERE job = 'job-322' AND told_at IS NOT NULL;
SELECT is(pg_temp.finish('job-322'), '2 2 0 0', 'but is told if it still fails after that');

-- A job that simply stops.
INSERT INTO scheduled_job_monitoring (job, started_at) VALUES ('job-322-late', now() - interval '3 days');
SELECT pg_temp.ran('job-322-late', 'completed', '2 days');
SELECT is(pg_temp.finish('job-322-late'), '3 3 0 0', 'a job that stopped running is told too');
SELECT is(pg_temp.alert('job-322-late'), 'late open', 'as late');
INSERT INTO scheduled_job_monitoring (job) VALUES ('job-322-new');
SELECT is(pg_temp.finish('job-322-new'), '3 3 0 0', 'a new job that hasn''t had its first run yet is not');

-- Nobody to tell: the alert waits instead of being marked as told.
SELECT pg_temp.ran('job-322-alone', 'failed', '1 minute');
SET LOCAL ROLE service_role;
SELECT record_scheduled_job_alert('job-322-alone', now() - interval '25 hours');
SELECT is((SELECT count(*) FROM announce_scheduled_job_alerts(ARRAY['p322-3@test.local'])), 0::bigint, 'an unconfirmed address is not staff');
SELECT is((SELECT count(*) FROM announce_scheduled_job_alerts(NULL)), 0::bigint, 'nor is an empty list');
RESET ROLE;
SELECT is((SELECT told_at FROM scheduled_job_alerts WHERE job = 'job-322-alone'), NULL, 'so the alert still waits for someone');
SELECT is(pg_temp.finish('job-322-alone'), '4 4 0 0', 'and is told when there is someone');

-- ── Everyone else ────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a3220000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok('SELECT * FROM announce_scheduled_job_alerts(ARRAY[''p322-4@test.local''])', '42501', NULL, 'a chapter owner can''t ask for the alerts');
SELECT throws_ok('SELECT record_scheduled_job_alert(''x'', now())', '42501', NULL, 'or open one');
SELECT throws_ok('SELECT error FROM scheduled_job_runs', '42501', NULL, 'or read why a run failed');
SELECT is((SELECT count(*) FROM notifications WHERE type = 'scheduled_job'), 0::bigint, 'or see the staff''s notices');
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT * FROM announce_scheduled_job_alerts(ARRAY[''x''])', '42501', NULL, 'nor can someone signed out');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
