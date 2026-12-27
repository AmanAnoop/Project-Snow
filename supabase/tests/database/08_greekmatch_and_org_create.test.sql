-- GreekMatch lock-down and organization creation (migration 071).
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'gm-a@test.local', now()),
  ('d0000000-0000-0000-0000-000000000002', 'gm-b@test.local', now()),
  ('d0000000-0000-0000-0000-000000000003', 'gm-c@test.local', now()),
  ('d0000000-0000-0000-0000-000000000004', 'outsider@test.local', now()),
  ('d0000000-0000-0000-0000-000000000005', 'founder@test.local', now());
INSERT INTO profiles (id, full_name) VALUES ('d0000000-0000-0000-0000-000000000005', 'Fran Founder')
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;

INSERT INTO organizations (id, name, type, invite_code, settings) VALUES
  ('dddddddd-0000-0000-0000-00000000000a', 'GM On', 'fraternity', 'GMON0001', '{"platform_modules":{"greekmatch":true}}'),
  ('dddddddd-0000-0000-0000-00000000000b', 'GM Off', 'fraternity', 'GMOFF001', '{}');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('dddddddd-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000001', 'general_member', 'active'),
  ('dddddddd-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('dddddddd-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('dddddddd-0000-0000-0000-00000000000b', 'd0000000-0000-0000-0000-000000000004', 'general_member', 'active');
INSERT INTO greekmatch_birthdates (user_id, birth_date)
SELECT ('d0000000-0000-0000-0000-00000000000' || g)::uuid, current_date - interval '21 years' FROM generate_series(1, 3) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name, age) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-00000000000a', 'A', 21),
  ('d0000000-0000-0000-0000-000000000002', 'dddddddd-0000-0000-0000-00000000000a', 'B', 21),
  ('d0000000-0000-0000-0000-000000000003', 'dddddddd-0000-0000-0000-00000000000a', 'C', 21);

-- One campus and open choices, so these checks are about something else.
UPDATE organizations SET campus = 'Sample U' WHERE invite_code LIKE 'GMO%';
UPDATE greekmatch_profiles SET same_org_ok = true, interested_in = '{everyone}';

-- Someone whose organization does not have the module.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM greekmatch_profiles), 0::bigint, 'an account outside an enabled organization cannot read any profiles');
SELECT throws_ok(
  $$INSERT INTO greekmatch_interactions (actor_id, target_id, action) VALUES ('d0000000-0000-0000-0000-000000000004', 'd0000000-0000-0000-0000-000000000001', 'like')$$,
  '42501', NULL, 'and cannot like anyone');

-- A likes B: no match yet.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM greekmatch_cards()), 2::bigint, 'a member with a profile in an enabled organization can browse');
SELECT lives_ok($$INSERT INTO greekmatch_interactions (actor_id, target_id, action) VALUES ('d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000002', 'like')$$, 'A likes B');
SELECT is((SELECT count(*) FROM greekmatch_matches), 0::bigint, 'one like does not make a match');
SELECT throws_ok(
  $$INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES ('d0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000003')$$,
  '42501', NULL, 'a user cannot create a match directly');

-- B likes A back: the match appears for both.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO greekmatch_interactions (actor_id, target_id, action) VALUES ('d0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000001', 'like')$$, 'B likes A back');
SELECT is((SELECT count(*) FROM greekmatch_matches), 1::bigint, 'a mutual like creates the match');
SELECT throws_ok(
  $$UPDATE greekmatch_matches SET user_a_id = 'd0000000-0000-0000-0000-000000000003' WHERE user_b_id = 'd0000000-0000-0000-0000-000000000002'$$,
  '42501', NULL, 'a party cannot swap someone else onto the match');
SELECT lives_ok($$UPDATE greekmatch_matches SET user_b_unmatched = true WHERE user_b_id = 'd0000000-0000-0000-0000-000000000002'$$, 'a party can still unmatch');

-- C never matched and sees nothing.
SELECT set_config('request.jwt.claims', '{"sub":"d0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM greekmatch_matches), 0::bigint, 'a third person cannot see the match');
SELECT throws_ok(
  $$SELECT create_onboarding_org('d0000000-0000-0000-0000-000000000003', 'Sneaky', 'fraternity')$$,
  '42501', NULL, 'organization creation cannot be called from a user session');
RESET ROLE;

-- Organization creation (server call).
SELECT lives_ok($$SELECT create_onboarding_org('d0000000-0000-0000-0000-000000000005', 'New Chapter', 'fraternity')$$, 'a new organization can be created');
SELECT is((SELECT role FROM org_members om JOIN organizations o ON o.id = om.org_id WHERE o.name = 'New Chapter'), 'owner', 'the creator is the owner');
SELECT is((SELECT mp.email FROM member_profiles mp JOIN organizations o ON o.id = mp.org_id WHERE o.name = 'New Chapter'), 'founder@test.local', 'the roster entry carries the account email');
SELECT is((SELECT mp.full_name FROM member_profiles mp JOIN organizations o ON o.id = mp.org_id WHERE o.name = 'New Chapter'), 'Fran Founder', 'and the profile name');

SELECT * FROM finish();
ROLLBACK;
