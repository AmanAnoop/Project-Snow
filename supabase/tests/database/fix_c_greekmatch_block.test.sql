-- Blocking ends a match (migration 309). People: 1 blocks 2.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3060000-0000-0000-0000-00000000000' || g)::uuid, 'gm306-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('c306aaaa-0000-0000-0000-000000000000', 'On', 'fraternity', 'C306ONE1', 'c306-one', '{"platform_modules":{"greekmatch":true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c306aaaa-0000-0000-0000-000000000000', ('c3060000-0000-0000-0000-00000000000' || g)::uuid, 'general_member', 'active' FROM generate_series(1, 3) g;
INSERT INTO greekmatch_birthdates (user_id, birth_date)
SELECT ('c3060000-0000-0000-0000-00000000000' || g)::uuid, current_date - interval '21 years' FROM generate_series(1, 3) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name)
SELECT ('c3060000-0000-0000-0000-00000000000' || g)::uuid, 'c306aaaa-0000-0000-0000-000000000000', 'P' || g FROM generate_series(1, 3) g;
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES ('c3060000-0000-0000-0000-000000000001', 'c3060000-0000-0000-0000-000000000002');

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3060000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.say(text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.greekmatch_messages (match_id, sender_id, body) SELECT m.id, auth.uid(), $1 FROM public.greekmatch_matches m;
$$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(2); PERFORM pg_temp.say('hello'); END $$;
SELECT is((SELECT count(*) FROM greekmatch_messages), 1::bigint, 'matched people can talk');

DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT lives_ok($$INSERT INTO greekmatch_blocks (blocker_id, blocked_id)
  VALUES (auth.uid(), 'c3060000-0000-0000-0000-000000000002')$$, 'one blocks the other');
SELECT is((SELECT count(*) FROM greekmatch_matches), 0::bigint, 'the blocker no longer sees the match');

DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT is((SELECT count(*) FROM greekmatch_matches), 0::bigint, 'nor does the other person');
SELECT is((SELECT count(*) FROM greekmatch_messages), 0::bigint, 'nor its messages');
SELECT is((SELECT count(*) FROM greekmatch_profiles WHERE user_id = 'c3060000-0000-0000-0000-000000000001'), 0::bigint, 'nor the profile');
SELECT is((SELECT count(*) FROM greekmatch_blocks), 0::bigint, 'and is not told who blocked');
RESET ROLE;
SELECT is((SELECT user_a_unmatched AND user_b_unmatched FROM greekmatch_matches
  WHERE user_a_id = 'c3060000-0000-0000-0000-000000000001'), true, 'the match is over');
SET LOCAL ROLE authenticated;
-- Even with the match's id in hand.
RESET ROLE;
CREATE TEMP TABLE ended AS SELECT id FROM greekmatch_matches WHERE user_a_id = 'c3060000-0000-0000-0000-000000000001';
GRANT SELECT ON ended TO authenticated;
SET LOCAL ROLE authenticated;
SELECT throws_ok($$INSERT INTO greekmatch_messages (match_id, sender_id, body) SELECT id, auth.uid(), 'still there?' FROM ended$$,
  '42501', NULL, 'and no message is accepted');

-- The other way round: the second to join blocks the first.
RESET ROLE;
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES ('c3060000-0000-0000-0000-000000000001', 'c3060000-0000-0000-0000-000000000003');
CREATE TEMP TABLE second AS SELECT id FROM greekmatch_matches WHERE user_b_id = 'c3060000-0000-0000-0000-000000000003';
GRANT SELECT ON second TO authenticated;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT is((SELECT public.greekmatch_match_visible(id) FROM second), false, 'someone outside a match is told nothing about it');
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is((SELECT public.greekmatch_match_visible(id) FROM second), true, 'a person in it sees it');
DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
INSERT INTO greekmatch_blocks (blocker_id, blocked_id) VALUES (auth.uid(), 'c3060000-0000-0000-0000-000000000001');
SELECT is((SELECT count(*) FROM greekmatch_matches), 0::bigint, 'gone for the one who blocked');
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is((SELECT count(*) FROM greekmatch_matches), 0::bigint, 'and for the one blocked');
SELECT is((SELECT public.greekmatch_match_visible(id) FROM second), false, 'who learns only that it is not visible');
SELECT hasnt_function('public', 'greekmatch_blocked_with', 'there is no way to ask who is blocked');

SELECT * FROM finish();
ROLLBACK;
