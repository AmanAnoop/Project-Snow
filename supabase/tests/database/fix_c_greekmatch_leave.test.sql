-- Deleting a GreekMatch profile (migration 333). 1 has no report; 2 has an
-- open one; 3 is suspended; 4 resumes.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

CREATE FUNCTION pg_temp.person(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('c3250000-0000-0000-0000-00000000000' || n)::uuid;
$$;
CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(n), 'role', 'authenticated')::text, true);
$$;
INSERT INTO auth.users (id, email) SELECT pg_temp.person(g), 'gm325-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c325aaaa-0000-0000-0000-000000000000', 'Leaving', 'fraternity', 'C325ONE1', 'c325-one');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c325aaaa-0000-0000-0000-000000000000', pg_temp.person(g), 'general_member', 'active' FROM generate_series(1, 5) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name, bio, suspended_at)
SELECT pg_temp.person(g), 'c325aaaa-0000-0000-0000-000000000000', 'P' || g, 'About me', CASE WHEN g = 3 THEN now() END
FROM generate_series(1, 5) g;
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES (pg_temp.person(1), pg_temp.person(4)), (pg_temp.person(2), pg_temp.person(4));
INSERT INTO greekmatch_messages (match_id, sender_id, body) SELECT id, user_a_id, 'hello' FROM greekmatch_matches
  WHERE user_b_id = pg_temp.person(4);
-- Person 5 has nothing to do with the report; each of 1 and 2 matched with them too.
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES (pg_temp.person(1), pg_temp.person(5)), (pg_temp.person(2), pg_temp.person(5));
INSERT INTO greekmatch_messages (match_id, sender_id, body)
SELECT m.id, s.sender, 'hi' FROM greekmatch_matches m CROSS JOIN LATERAL (VALUES (m.user_a_id), (m.user_b_id)) AS s(sender)
  WHERE m.user_b_id = pg_temp.person(5);
INSERT INTO greekmatch_blocks (blocker_id, blocked_id) VALUES (pg_temp.person(1), pg_temp.person(2));
INSERT INTO audit_logs (org_id, actor_id, action, resource_id, metadata) VALUES
  ('c325aaaa-0000-0000-0000-000000000000', pg_temp.person(4), 'greekmatch_report', pg_temp.person(2)::text, '{"status":"open"}');

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT throws_ok($$SELECT public.greekmatch_leave(pg_temp.person(2))$$, '42501', NULL, 'members cannot call it, or learn what is kept');
SELECT throws_ok($$SELECT public.greekmatch_report_open(pg_temp.person(2))$$, '42501', NULL, 'nor ask whether a report is open');
DO $$ BEGIN PERFORM set_config('request.jwt.claims', '', true); END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT is(public.greekmatch_leave(pg_temp.person(1)), false, 'no open report: nothing to keep');
SELECT is(public.greekmatch_leave(pg_temp.person(2)), true, 'an open report keeps the evidence');
SELECT lives_ok($$SELECT public.greekmatch_leave(pg_temp.person(3))$$, 'a suspended person can leave too');

RESET ROLE;
SELECT is((SELECT count(*) FROM greekmatch_profiles WHERE user_id IN (pg_temp.person(1), pg_temp.person(2))), 0::bigint, 'profiles are removed');
SELECT is((SELECT bool_and(user_a_unmatched) FROM greekmatch_matches
  WHERE user_b_id = pg_temp.person(4)), true, 'matches are over, from the leaver''s side');
SELECT is((SELECT count(*) FROM greekmatch_messages WHERE sender_id = pg_temp.person(1)), 0::bigint, 'messages are removed');
SELECT is((SELECT count(*) FROM greekmatch_messages WHERE sender_id = pg_temp.person(2)), 2::bigint, 'except while a report is open');

-- What the unrelated person reads is the same whether or not anything was kept.
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(5); END $$;
SELECT is((SELECT count(*) FROM greekmatch_messages WHERE sender_id = pg_temp.person(1)), 0::bigint, 'nothing from the one with no report');
SELECT is((SELECT count(*) FROM greekmatch_messages WHERE sender_id = pg_temp.person(2)), 0::bigint, 'nothing from the reported one either');
SELECT is((SELECT count(*) FROM greekmatch_messages WHERE sender_id = pg_temp.person(5)), 2::bigint, 'and their own messages are still there');
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT is((SELECT count(*) FROM greekmatch_messages WHERE sender_id = pg_temp.person(2)), 0::bigint, 'the leaver does not see them');
RESET ROLE;
DO $$ BEGIN PERFORM set_config('request.jwt.claims', '', true); END $$;
SELECT is((SELECT count(*) FROM greekmatch_blocks WHERE blocker_id = pg_temp.person(1)), 1::bigint, 'a block stays');
SELECT is((SELECT suspended_at IS NOT NULL AND bio IS NULL AND display_name = 'Removed' FROM greekmatch_profiles
  WHERE user_id = pg_temp.person(3)), true, 'a suspended profile is emptied and stays suspended');
SELECT ok(NOT has_function_privilege('anon', 'public.greekmatch_leave(uuid)', 'EXECUTE'), 'signed out cannot call it');

-- Resume: person 4 is paused and may not take part while the chapter has it off.
UPDATE greekmatch_profiles SET paused = true WHERE user_id = pg_temp.person(4);
INSERT INTO greekmatch_birthdates (user_id, birth_date) VALUES (pg_temp.person(4), current_date - interval '20 years');
UPDATE organizations SET settings = '{"platform_modules":{"greekmatch":false}}' WHERE id = 'c325aaaa-0000-0000-0000-000000000000';
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(4); END $$;
SELECT throws_ok($$SELECT public.greekmatch_resume()$$, '42501', 'GreekMatch is not open to you right now', 'not eligible: refused');
SELECT is((SELECT paused FROM greekmatch_profiles WHERE user_id = pg_temp.person(4)), true, 'and still paused');
RESET ROLE;
DO $$ BEGIN PERFORM set_config('request.jwt.claims', '', true); END $$;
UPDATE organizations SET settings = '{"platform_modules":{"greekmatch":true}}' WHERE id = 'c325aaaa-0000-0000-0000-000000000000';
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(4); END $$;
SELECT lives_ok($$SELECT public.greekmatch_resume()$$, 'eligible: resumed');
SELECT is((SELECT paused FROM greekmatch_profiles WHERE user_id = pg_temp.person(4)), false, 'and no longer paused');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
