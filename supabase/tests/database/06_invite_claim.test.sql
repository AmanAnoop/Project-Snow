-- Joining claims the invited roster row (migration 069). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'Invited@Test.local', now()),
  ('c0000000-0000-0000-0000-000000000002', 'unconfirmed@test.local', NULL),
  ('c0000000-0000-0000-0000-000000000003', 'boss@test.local', now()),
  ('c0000000-0000-0000-0000-000000000004', 'walkin@test.local', now());
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'ALPHA123', 'alphaslug');
INSERT INTO member_profiles (id, org_id, full_name, email, role, membership_status) VALUES
  ('a2000000-0000-0000-0000-00000000000a', 'aaaaaaaa-0000-0000-0000-000000000000', 'invited', 'invited@test.local', 'social_chair', 'pending_invite'),
  ('a2000000-0000-0000-0000-00000000000b', 'aaaaaaaa-0000-0000-0000-000000000000', 'Imported Name', 'unconfirmed@test.local', 'secretary', 'active'),
  ('a2000000-0000-0000-0000-00000000000c', 'aaaaaaaa-0000-0000-0000-000000000000', 'boss', 'boss@test.local', 'treasurer', 'pending_invite');

SELECT lives_ok($$SELECT join_org_by_invite_code('c0000000-0000-0000-0000-000000000001', 'alpha123')$$, 'invited member joins');
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000' AND lower(email) = 'invited@test.local'), 1::bigint, 'no duplicate roster row');
SELECT is((SELECT user_id FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-00000000000a'), 'c0000000-0000-0000-0000-000000000001'::uuid, 'the invited row is linked to the account');
SELECT is((SELECT membership_status::text FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-00000000000a'), 'active', 'the invited row becomes active');
-- Changed by Agent 14 (migration 213): joining never hands out a role; seats come from officer invites.
SELECT is((SELECT role FROM org_members WHERE user_id = 'c0000000-0000-0000-0000-000000000001'), 'general_member', 'joining gives a general member even when the roster row names a role');

SELECT lives_ok($$SELECT join_org_by_invite_code('c0000000-0000-0000-0000-000000000002', 'ALPHA123')$$, 'member with unconfirmed email joins');
SELECT is((SELECT role FROM org_members WHERE user_id = 'c0000000-0000-0000-0000-000000000002'), 'general_member', 'an unconfirmed email does not receive the invited role');
SELECT is((SELECT full_name FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-00000000000b'), 'Imported Name', 'an imported name is kept');
-- Changed by Agent 14 (migration 213): an unconfirmed email no longer takes over a roster row,
-- so someone who signs up with another person's address cannot claim their entry.
SELECT is((SELECT user_id FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-00000000000b'), NULL::uuid, 'an unconfirmed email does not take over the imported roster row');

SELECT lives_ok($$SELECT join_org_by_invite_code('c0000000-0000-0000-0000-000000000003', 'ALPHA123')$$, 'member invited as treasurer joins');
SELECT is((SELECT role FROM org_members WHERE user_id = 'c0000000-0000-0000-0000-000000000003'), 'general_member', 'an executive role is never granted by an invite');

SELECT lives_ok($$SELECT join_org_by_invite_code('c0000000-0000-0000-0000-000000000004', 'ALPHA123')$$, 'someone not on the roster joins');
SELECT is((SELECT count(*) FROM member_profiles WHERE user_id = 'c0000000-0000-0000-0000-000000000004'), 1::bigint, 'and gets a new roster row');
SELECT lives_ok($$SELECT join_org_by_invite_code('c0000000-0000-0000-0000-000000000004', 'ALPHA123')$$, 'joining twice is harmless');
-- Changed by Agent 14: five rows, because the unconfirmed person got their own entry (see above).
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000'), 5::bigint, 'four people plus the unclaimed imported row');

SELECT * FROM finish();
ROLLBACK;
