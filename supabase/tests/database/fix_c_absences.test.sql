-- Excused absences (migration 354). Run with: supabase test db
-- People: 1 president, 2 and 3 general members, 4 suspended member, 5 another chapter's president.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3970000-0000-0000-0000-00000000000' || g)::uuid, 'p397-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a397aaaa-0000-0000-0000-000000000000', 'Chapter 397', 'fraternity', 'A397ONE1', 'a397-one'), ('a397bbbb-0000-0000-0000-000000000000', 'Other 397', 'fraternity', 'A397TWO2', 'a397-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 5 THEN 'a397bbbb-0000-0000-0000-000000000000' ELSE 'a397aaaa-0000-0000-0000-000000000000' END::uuid, ('a3970000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'president', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (4, 'general_member', 'suspended'), (5, 'president', 'active')) p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a3971000-0000-0000-0000-00000000000' || g)::uuid, 'a397aaaa-0000-0000-0000-000000000000', ('a3970000-0000-0000-0000-00000000000' || g)::uuid, 'M' || g, 'p397-' || g || '@test.local' FROM generate_series(1, 4) g
ON CONFLICT DO NOTHING;
INSERT INTO events (id, org_id, title, type, starts_at)
SELECT ('a3972000-0000-0000-0000-00000000000' || g)::uuid, 'a397aaaa-0000-0000-0000-000000000000', 'E' || g, 'chapter_meeting', now() - (g || ' days')::interval FROM generate_series(1, 2) g;
-- Member 2 attends the first event only; member 3 attends both.
INSERT INTO event_rsvps (event_id, member_id, checked_in) VALUES
  ('a3972000-0000-0000-0000-000000000001', 'a3971000-0000-0000-0000-000000000002', true),
  ('a3972000-0000-0000-0000-000000000001', 'a3971000-0000-0000-0000-000000000003', true),
  ('a3972000-0000-0000-0000-000000000002', 'a3971000-0000-0000-0000-000000000003', true);

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a3970000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.rate(n int) RETURNS int LANGUAGE sql SECURITY DEFINER AS $$
  SELECT attendance_rate FROM public.member_profiles WHERE org_id = 'a397aaaa-0000-0000-0000-000000000000' AND user_id = ('a3970000-0000-0000-0000-00000000000' || n)::uuid;
$$;

SELECT is(pg_temp.rate(2), 50, 'before: one of two');
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(4); END $$;
SELECT throws_ok($$SELECT request_absence('a3972000-0000-0000-0000-000000000002', 'x')$$, '42501', NULL, 'a suspended member cannot ask');
DO $$ BEGIN PERFORM pg_temp.sign_in(5); END $$;
SELECT throws_ok($$SELECT request_absence('a3972000-0000-0000-0000-000000000002', 'x')$$, '42501', NULL, 'nor someone from another chapter');
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT lives_ok($$SELECT request_absence('a3972000-0000-0000-0000-000000000002', 'Exam')$$, 'a member asks');
SELECT is((SELECT count(*) FROM event_absences), 1::bigint, 'and sees their own');
SELECT throws_ok($$SELECT decide_absence((SELECT id FROM event_absences), true)$$, '42501', NULL, 'but cannot approve it');
DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT is((SELECT count(*) FROM event_absences), 0::bigint, 'another member sees nothing');
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT lives_ok($$SELECT decide_absence((SELECT id FROM event_absences), true)$$, 'the president approves');
SELECT throws_ok($$SELECT decide_absence((SELECT id FROM event_absences), false)$$, 'P0001', NULL, 'once');
SELECT is(pg_temp.rate(2), 100, 'the excused event no longer counts against them');
SELECT is(pg_temp.rate(3), 100, 'and nobody else changes');

SELECT * FROM finish();
ROLLBACK;
