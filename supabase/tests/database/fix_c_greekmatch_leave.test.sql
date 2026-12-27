-- Deleting a GreekMatch profile (migration 325). 1 has no report; 2 has an
-- open one; 3 is suspended.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

CREATE FUNCTION pg_temp.person(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('c3250000-0000-0000-0000-00000000000' || n)::uuid;
$$;
CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(n), 'role', 'authenticated')::text, true);
$$;
INSERT INTO auth.users (id, email) SELECT pg_temp.person(g), 'gm325-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c325aaaa-0000-0000-0000-000000000000', 'Leaving', 'fraternity', 'C325ONE1', 'c325-one');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c325aaaa-0000-0000-0000-000000000000', pg_temp.person(g), 'general_member', 'active' FROM generate_series(1, 4) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name, bio, suspended_at)
SELECT pg_temp.person(g), 'c325aaaa-0000-0000-0000-000000000000', 'P' || g, 'About me', CASE WHEN g = 3 THEN now() END
FROM generate_series(1, 4) g;
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES (pg_temp.person(1), pg_temp.person(4)), (pg_temp.person(2), pg_temp.person(4));
INSERT INTO greekmatch_messages (match_id, sender_id, body) SELECT id, user_a_id, 'hello' FROM greekmatch_matches
  WHERE user_b_id = pg_temp.person(4);
INSERT INTO greekmatch_blocks (blocker_id, blocked_id) VALUES (pg_temp.person(1), pg_temp.person(2));
INSERT INTO audit_logs (org_id, actor_id, action, resource_id, metadata) VALUES
  ('c325aaaa-0000-0000-0000-000000000000', pg_temp.person(4), 'greekmatch_report', pg_temp.person(2)::text, '{"status":"open"}');

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is(public.greekmatch_leave(), false, 'no open report: nothing to keep');
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT is(public.greekmatch_leave(), true, 'an open report keeps the evidence');
DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT lives_ok($$SELECT public.greekmatch_leave()$$, 'a suspended person can leave too');

RESET ROLE;
SELECT is((SELECT count(*) FROM greekmatch_profiles WHERE user_id IN (pg_temp.person(1), pg_temp.person(2))), 0::bigint, 'profiles are removed');
SELECT is((SELECT bool_and(user_a_unmatched AND NOT user_b_unmatched) FROM greekmatch_matches
  WHERE user_b_id = pg_temp.person(4)), true, 'matches are over, from the leaver''s side');
SELECT is((SELECT count(*) FROM greekmatch_messages WHERE sender_id = pg_temp.person(1)), 0::bigint, 'messages are removed');
SELECT is((SELECT count(*) FROM greekmatch_messages WHERE sender_id = pg_temp.person(2)), 1::bigint, 'except while a report is open');
SELECT is((SELECT count(*) FROM greekmatch_blocks WHERE blocker_id = pg_temp.person(1)), 1::bigint, 'a block stays');
SELECT is((SELECT suspended_at IS NOT NULL AND bio IS NULL AND display_name = 'Removed' FROM greekmatch_profiles
  WHERE user_id = pg_temp.person(3)), true, 'a suspended profile is emptied and stays suspended');
SELECT ok(NOT has_function_privilege('anon', 'public.greekmatch_leave()', 'EXECUTE'), 'signed out cannot call it');

SELECT * FROM finish();
ROLLBACK;
