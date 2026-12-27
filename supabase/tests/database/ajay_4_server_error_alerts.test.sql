-- Server errors reach the platform's staff, and one fault never sends hundreds (migration 356). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('a3560000-0000-0000-0001-000000000001', 'staff-356@test.local', now()), ('a3560000-0000-0000-0001-000000000002', 'unconfirmed-356@test.local', NULL), ('a3560000-0000-0000-0001-000000000003', 'member-356@test.local', now());
DELETE FROM server_errors;
CREATE FUNCTION pg_temp.fails(p_what text, p_times int DEFAULT 1, p_staff text[] DEFAULT ARRAY['Staff-356@test.local ', 'unconfirmed-356@test.local']) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT title || ' ' || array_length(user_ids, 1) FROM public.record_server_error(p_what, 'GET /api/' || p_what, 'TypeError', NULL, p_times, p_staff)), 'nobody told') $$;
CREATE FUNCTION pg_temp.notices() RETURNS text LANGUAGE sql AS $$ SELECT coalesce(string_agg(DISTINCT right(user_id::text, 1), ','), '') || ' ' || count(*) FROM public.notifications WHERE user_id::text LIKE 'a3560000%' $$;

SELECT is(pg_temp.fails('events'), 'Something failed on the site 1', 'the first time staff are told');
SELECT is(pg_temp.notices(), '1 1', 'in their notifications: only confirmed staff');
SELECT is((SELECT title || ' ' || link || ' ' || (body LIKE 'GET /api/events.%') FROM notifications WHERE user_id = 'a3560000-0000-0000-0001-000000000001'), 'Something failed on the site /platform-admin true', 'with where it happened and where to look');
SELECT is((SELECT string_agg(DISTINCT pg_temp.fails('events', 10), '') FROM generate_series(1, 200)), 'nobody told', 'the same fault two thousand times more tells nobody');
SELECT is((SELECT times FROM server_errors WHERE fingerprint = 'events'), 2001::bigint, 'and is counted');
SELECT is(pg_temp.notices(), '1 1', 'one notice');

UPDATE server_errors SET told_at = now() - interval '6 hours 1 minute';
SELECT is(pg_temp.fails('events'), 'Something failed on the site 1', 'still failing after six hours, they are told again');
SELECT is((SELECT string_agg(pg_temp.fails('part' || g), ', ' ORDER BY g) FROM generate_series(1, 4) g), 'Something failed on the site 1, Something failed on the site 1, Something failed on the site 1, Something failed on the site 1', 'other faults are told too');
SELECT is(pg_temp.fails('part5'), 'Many things are failing on the site 1', 'the sixth in an hour is one summary');
SELECT is((SELECT string_agg(DISTINCT pg_temp.fails('more' || g), '') FROM generate_series(1, 100) g), 'nobody told', 'and a hundred more tell nobody');
SELECT is(pg_temp.notices(), '1 7', 'seven notices in all');
UPDATE server_errors SET told_at = told_at - interval '61 minutes';
SELECT is(pg_temp.fails('more1'), 'Something failed on the site 1', 'an hour later a fault nobody heard about is told');

SELECT is(pg_temp.fails('unheard', 1, '{}'), 'nobody told', 'with no staff set nobody is told');
SELECT ok((SELECT told_at IS NULL FROM server_errors WHERE fingerprint = 'unheard'), 'and it isn''t marked as told');
SELECT is(pg_temp.fails('unheard'), 'Something failed on the site 1', 'so the first staff member still hears');
UPDATE server_errors SET last_at = now() - interval '31 days' WHERE fingerprint = 'part1';
SELECT pg_temp.fails('events');
SELECT is((SELECT count(*) FROM server_errors WHERE fingerprint = 'part1'), 0::bigint, 'old ones go after 30 days');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a3560000-0000-0000-0001-000000000001","role":"authenticated"}', true);
SELECT throws_ok('SELECT count(*) FROM server_errors', '42501', NULL, 'nobody signed in reads them directly, staff included');
SELECT throws_ok($$SELECT * FROM record_server_error('x', 'x', 'x', NULL, 1, ARRAY['staff-356@test.local'])$$, '42501', NULL, 'or sends one');
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT * FROM record_server_error('x', 'x', 'x', NULL, 1, ARRAY['staff-356@test.local'])$$, '42501', NULL, 'nor does someone signed out');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
