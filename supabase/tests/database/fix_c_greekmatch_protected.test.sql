-- GreekMatch profile fields only TouseOS sets, and suspension (migration 302).
-- People: 1 member, 2 member, 3 suspended profile, 4 in another chapter.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3010000-0000-0000-0000-00000000000' || g)::uuid, 'gm301-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('c301aaaa-0000-0000-0000-000000000000', 'On', 'fraternity', 'C301ONE1', 'c301-one', '{"platform_modules":{"greekmatch":true}}'),
  ('c301bbbb-0000-0000-0000-000000000000', 'Other', 'fraternity', 'C301TWO2', 'c301-two', '{"platform_modules":{"greekmatch":true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN g = 4 THEN 'c301bbbb-0000-0000-0000-000000000000' ELSE 'c301aaaa-0000-0000-0000-000000000000' END::uuid,
  ('c3010000-0000-0000-0000-00000000000' || g)::uuid, 'general_member', 'active' FROM generate_series(1, 4) g;
INSERT INTO greekmatch_birthdates (user_id, birth_date)
SELECT ('c3010000-0000-0000-0000-00000000000' || g)::uuid, current_date - interval '21 years' FROM generate_series(1, 4) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name, age)
SELECT ('c3010000-0000-0000-0000-00000000000' || g)::uuid, 'c301aaaa-0000-0000-0000-000000000000', 'P' || g, 21 FROM generate_series(1, 3) g;
-- One campus and open choices, so these checks are about something else.
UPDATE organizations SET campus = 'Sample U' WHERE invite_code LIKE 'C301%';
UPDATE greekmatch_profiles SET same_org_ok = true, interested_in = '{everyone}';

UPDATE greekmatch_profiles SET suspended_at = now() WHERE user_id = 'c3010000-0000-0000-0000-000000000003';
INSERT INTO greekmatch_matches (user_a_id, user_b_id)
VALUES ('c3010000-0000-0000-0000-000000000001', 'c3010000-0000-0000-0000-000000000003');

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3010000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;

-- ── What a person cannot set ─────────────────────────────────
SELECT throws_ok($$UPDATE greekmatch_profiles SET verified = true WHERE user_id = auth.uid()$$, '42501', NULL, 'not verified');
SELECT throws_ok($$UPDATE greekmatch_profiles SET user_id = 'c3010000-0000-0000-0000-000000000004' WHERE user_id = auth.uid()$$, '42501', NULL, 'not someone else''s profile');
SELECT throws_ok($$UPDATE greekmatch_profiles SET org_id = 'c301bbbb-0000-0000-0000-000000000000' WHERE user_id = auth.uid()$$, '42501', NULL, 'not another chapter');
SELECT lives_ok($$UPDATE greekmatch_profiles SET bio = 'Hi', paused = false, org_id = org_id WHERE user_id = auth.uid()$$, 'the rest is theirs');
SELECT is((SELECT count(*) FROM greekmatch_cards()), 1::bigint, 'a suspended profile is not shown');

-- ── While suspended ──────────────────────────────────────────
DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT throws_ok($$UPDATE greekmatch_profiles SET suspended_at = NULL WHERE user_id = auth.uid()$$, '42501', NULL, 'cannot lift it');
SELECT lives_ok($$UPDATE greekmatch_profiles SET paused = false, is_active = true WHERE user_id = auth.uid()$$, 'saving again is allowed');
SELECT is((SELECT count(*) FROM greekmatch_cards()), 0::bigint, 'and still cannot browse');
SELECT throws_ok($$DELETE FROM greekmatch_profiles WHERE user_id = auth.uid()$$, '42501', NULL, 'nor delete and start again');
SELECT throws_ok($$INSERT INTO greekmatch_interactions (actor_id, target_id, action)
  VALUES (auth.uid(), 'c3010000-0000-0000-0000-000000000002', 'like')$$, '42501', NULL, 'nor like');
SELECT lives_ok($$INSERT INTO greekmatch_interactions (actor_id, target_id, action)
  VALUES (auth.uid(), 'c3010000-0000-0000-0000-000000000002', 'block')$$, 'but may still block');
SELECT throws_ok($$INSERT INTO greekmatch_messages (match_id, sender_id, body)
  SELECT id, auth.uid(), 'hello' FROM greekmatch_matches$$, '42501', NULL, 'nor send a message');

-- ── A new profile ────────────────────────────────────────────
DO $$ BEGIN PERFORM pg_temp.sign_in(4); END $$;
SELECT throws_ok($$INSERT INTO greekmatch_profiles (user_id, org_id, display_name, age)
  VALUES (auth.uid(), 'c301aaaa-0000-0000-0000-000000000000', 'Four', 21)$$, '42501', NULL, 'cannot name a chapter they are not in');

-- ── Moving chapters ──────────────────────────────────────────
RESET ROLE;
UPDATE org_members SET status = 'removed' WHERE user_id = 'c3010000-0000-0000-0000-000000000002';
INSERT INTO org_members (org_id, user_id, role, status)
VALUES ('c301bbbb-0000-0000-0000-000000000000', 'c3010000-0000-0000-0000-000000000002', 'general_member', 'active');
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT lives_ok($$UPDATE greekmatch_profiles SET org_id = 'c301bbbb-0000-0000-0000-000000000000' WHERE user_id = auth.uid()$$,
  'someone who has moved takes their profile along');

SELECT * FROM finish();
ROLLBACK;
