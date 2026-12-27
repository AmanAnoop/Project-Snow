-- Tenant-isolation tests (pgTAP). Run with: supabase test db
-- Two chapters, A and B. Nothing a user of B does may read or change A.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;

SELECT * FROM no_plan();

-- ── Fixtures (as postgres, bypassing RLS) ────────────────────
INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'owner-a@test.local'),
  ('a0000000-0000-0000-0000-000000000002', 'president-a@test.local'),
  ('a0000000-0000-0000-0000-000000000003', 'prchair-a@test.local'),
  ('a0000000-0000-0000-0000-000000000004', 'member-a@test.local'),
  ('a0000000-0000-0000-0000-000000000005', 'removed-treasurer-a@test.local'),
  ('a0000000-0000-0000-0000-000000000007', 'vicepresident-a@test.local'),
  ('a0000000-0000-0000-0000-000000000008', 'treasurer-a@test.local'),
  ('b0000000-0000-0000-0000-000000000001', 'owner-b@test.local'),
  ('b0000000-0000-0000-0000-000000000002', 'member-b@test.local');

INSERT INTO organizations (id, name, type, invite_code, join_slug, stripe_account_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'ALPHA123', 'alphaslug', 'acct_alpha'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'Beta',  'fraternity', 'BETA1234', 'betaslug', 'acct_beta');

INSERT INTO org_members (id, org_id, user_id, role, status) VALUES
  ('a1000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('a1000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000002', 'president', 'active'),
  ('a1000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000003', 'pr_chair', 'active'),
  ('a1000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('a1000000-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000005', 'treasurer', 'active'),
  ('a1000000-0000-0000-0000-000000000007', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000007', 'vice_president', 'active'),
  ('a1000000-0000-0000-0000-000000000008', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000008', 'treasurer', 'active'),
  ('b1000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('b1000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002', 'general_member', 'active');

-- Removing the treasurer the way the app does (status only).
UPDATE org_members SET status = 'removed' WHERE id = 'a1000000-0000-0000-0000-000000000005';

INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'Member A', 'member-a@test.local'),
  ('b2000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002', 'Member B', 'member-b@test.local');

INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2000000-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000005', 'Removed Treasurer', 'removed-treasurer-a@test.local');
INSERT INTO nme_modules (id, org_id, title) VALUES
  ('b5000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000000', 'Beta history');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'treasurer', 'pending_invite');
INSERT INTO auth.users (id, email) VALUES ('c0000000-0000-0000-0000-000000000001', 'newcomer@test.local');

INSERT INTO events (id, org_id, title, starts_at, is_private, status) VALUES
  ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'Alpha open mixer', now() + interval '3 days', false, 'upcoming'),
  ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'Alpha ritual',     now() + interval '4 days', true,  'upcoming');

INSERT INTO payments (id, org_id, member_id, amount, paid_amount, status) VALUES
  ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000004', 600, 0, 'pending');

INSERT INTO big_little_matches (org_id, big_id, little_id, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000004', 'a2000000-0000-0000-0000-000000000004', 'suggested');

INSERT INTO stripe_webhook_events (event_id) VALUES ('evt_test_1');

INSERT INTO storage.objects (bucket_id, name) VALUES
  ('documents', 'aaaaaaaa-0000-0000-0000-000000000000/bylaws.pdf'),
  ('photos',    'event-covers/aaaaaaaa-0000-0000-0000-000000000000/cover.jpg'),
  ('documents', 'travel/aaaaaaaa-0000-0000-0000-000000000000/trip/contract.pdf');
-- A receipt belongs to whoever uploaded it: one from member A, one from the PR chair.
INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES
  ('receipts',  'aaaaaaaa-0000-0000-0000-000000000000/receipts/1-dinner.pdf', 'a0000000-0000-0000-0000-000000000004'),
  ('receipts',  'aaaaaaaa-0000-0000-0000-000000000000/receipts/2-flyers.pdf', 'a0000000-0000-0000-0000-000000000003');

-- ── 1. A member of chapter B cannot read chapter A ───────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);

SELECT is((SELECT count(*) FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), 0::bigint,
  'B member cannot read chapter A''s organization row (invite code, Stripe account)');
SELECT is((SELECT count(*) FROM organizations), 1::bigint, 'B member sees only their own organization');
SELECT is((SELECT count(*) FROM org_members WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000'), 0::bigint,
  'B member cannot read chapter A''s memberships');
SELECT is((SELECT count(*) FROM member_profiles WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000'), 0::bigint,
  'B member cannot read chapter A''s roster');
SELECT is((SELECT count(*) FROM events WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000'), 0::bigint,
  'B member cannot list chapter A''s events, even non-private ones');
SELECT is((SELECT count(*) FROM payments), 0::bigint, 'B member cannot read chapter A''s payments');
SELECT is((SELECT count(*) FROM big_little_matches), 0::bigint, 'B member cannot read chapter A''s big/little matches');
SELECT is((SELECT count(*) FROM storage.objects), 0::bigint,
  'B member cannot see any of chapter A''s stored files');

SELECT throws_ok(
  $$ INSERT INTO org_members (org_id, user_id, role, status)
     VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002', 'general_member', 'active') $$,
  '42501', NULL, 'A user cannot insert themselves into another chapter');
SELECT throws_ok(
  $$ SELECT join_org_by_invite_code('b0000000-0000-0000-0000-000000000002', 'ALPHA123') $$,
  '42501', NULL, 'The join RPC cannot be called from a user session');
SELECT throws_ok(
  $$ UPDATE member_profiles SET org_id = 'aaaaaaaa-0000-0000-0000-000000000000'
     WHERE id = 'b2000000-0000-0000-0000-000000000002' $$,
  '42501', NULL, 'A member cannot move their profile onto another chapter''s roster');
SELECT throws_ok(
  $$ UPDATE member_profiles SET role = 'president' WHERE id = 'b2000000-0000-0000-0000-000000000002' $$,
  '42501', NULL, 'A member cannot change their own roster role');
SELECT lives_ok(
  $$ UPDATE member_profiles SET phone = '+15555550100' WHERE id = 'b2000000-0000-0000-0000-000000000002' $$,
  'A member can still edit their own contact details');
SELECT throws_ok(
  $$ INSERT INTO audit_logs (org_id, actor_id, action)
     VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002', 'forged') $$,
  '42501', NULL, 'Audit entries cannot be forged for another chapter');
SELECT throws_ok(
  $$ SELECT notify_org_officers('aaaaaaaa-0000-0000-0000-000000000000', 'x', 'x', 'x', '/x') $$,
  '42501', NULL, 'notify_org_officers cannot be called directly');
SELECT throws_ok(
  $$ INSERT INTO storage.objects (bucket_id, name)
     VALUES ('photos', 'aaaaaaaa-0000-0000-0000-000000000000/evil.jpg') $$,
  '42501', NULL, 'B member cannot upload into chapter A''s folder');

SELECT throws_ok(
  $$ INSERT INTO nme_progress (org_id, member_id, module_id, completed, score)
     VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'b2000000-0000-0000-0000-000000000002', 'b5000000-0000-0000-0000-000000000001', true, 100) $$,
  '42501', NULL, 'B member cannot write new-member progress into chapter A');
SELECT lives_ok(
  $$ INSERT INTO nme_progress (org_id, member_id, module_id, completed, score)
     VALUES ('bbbbbbbb-0000-0000-0000-000000000000', 'b2000000-0000-0000-0000-000000000002', 'b5000000-0000-0000-0000-000000000001', true, 100) $$,
  'A member can still record their own progress in their own chapter');
SELECT throws_ok(
  $$ SELECT notify_member_user('a2000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000000', 'x', 'x', 'x', '/x') $$,
  '42501', NULL, 'notify_member_user cannot be called directly');
SELECT throws_ok(
  $$ SELECT create_onboarding_org('b0000000-0000-0000-0000-000000000002', 'Evil', 'fraternity') $$,
  '42501', NULL, 'The create-organization RPC cannot be called from a user session');
SELECT throws_ok(
  $$ INSERT INTO storage.objects (bucket_id, name)
     VALUES ('photos', 'greekmatch/b0000000-0000-0000-0000-000000000002/me.jpg') $$,
  '42501', NULL, 'GreekMatch photos are added by the server, not straight from a user session');
SELECT throws_ok(
  $$ INSERT INTO storage.objects (bucket_id, name)
     VALUES ('photos', 'greekmatch/a0000000-0000-0000-0000-000000000004/me.jpg') $$,
  '42501', NULL, 'A user cannot upload into someone else''s GreekMatch folder');

-- A pending (not yet accepted) treasurer invite carries no finance access.
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is(is_org_finance_officer('bbbbbbbb-0000-0000-0000-000000000000'), false, 'A pending invite is not a finance officer');
SELECT is(is_org_budget_editor('bbbbbbbb-0000-0000-0000-000000000000'), false, 'A pending invite is not a budget editor');
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id IN ('documents','photos')), 3::bigint,
  'A member of chapter A can see chapter A''s files (all three path layouts)');
SELECT is((SELECT array_agg(name) FROM storage.objects WHERE bucket_id = 'receipts'),
  ARRAY['aaaaaaaa-0000-0000-0000-000000000000/receipts/1-dinner.pdf'],
  'A member sees the receipt they uploaded and nobody else''s');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT array_agg(name) FROM storage.objects WHERE bucket_id = 'receipts'),
  ARRAY['aaaaaaaa-0000-0000-0000-000000000000/receipts/2-flyers.pdf'],
  'An officer without finance access sees only their own receipt');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'), 2::bigint,
  'A finance officer sees every receipt in their chapter');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'), 0::bigint,
  'A removed treasurer sees no receipts');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'), 0::bigint,
  'Another chapter''s owner sees none of chapter A''s receipts');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM events), 2::bigint, 'A member of chapter A can see chapter A''s events');

-- ── 2. Anonymous visitors ────────────────────────────────────
RESET ROLE;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);

SELECT is((SELECT count(*) FROM events), 0::bigint, 'Anonymous visitors cannot list events');
SELECT is((SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts'), 0::bigint, 'Anonymous visitors cannot see receipts');
SELECT is((SELECT count(*) FROM organizations), 0::bigint, 'Anonymous visitors cannot list organizations');
SELECT is((SELECT count(*) FROM nme_progress), 0::bigint, 'Anonymous visitors cannot read nme_progress');
SELECT is((SELECT count(*) FROM big_little_matches), 0::bigint, 'Anonymous visitors cannot read big_little_matches');
SELECT is((SELECT count(*) FROM stripe_webhook_events), 0::bigint, 'Anonymous visitors cannot read stripe_webhook_events');
SELECT is((SELECT get_public_event('a3000000-0000-0000-0000-000000000001') ->> 'title'), 'Alpha open mixer',
  'A non-private event is still reachable by its share link');
SELECT ok((SELECT get_public_event('a3000000-0000-0000-0000-000000000001')) ? 'budget_amount' = false,
  'The public event payload carries no internal columns');
SELECT is((SELECT get_public_event('a3000000-0000-0000-0000-000000000002')), NULL,
  'A private event is not reachable by its id');
SELECT is((SELECT name FROM get_public_org_by_join_slug('alphaslug')), 'Alpha',
  'The public interest page can look up a chapter''s display name by its join slug');
SELECT is((SELECT count(*) FROM get_public_org_by_join_slug('ALPHA123')), 0::bigint,
  'The member invite code does not work as a public lookup key');
SELECT is((SELECT count(*) FROM get_public_org_by_join_slug('')), 0::bigint,
  'An empty slug matches nothing');

-- ── 3. Officers cannot escalate or redirect money ────────────
-- As the vice president: since 095 a PR chair cannot change this row at all
-- (02_access_gaps), so these need someone who can, to reach the column rules.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);

SELECT throws_ok(
  $$ UPDATE organizations SET stripe_account_id = 'acct_attacker' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', NULL, 'An officer cannot change the Stripe payout account');
SELECT throws_ok(
  $$ UPDATE organizations SET platform_plan = 'enterprise' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', NULL, 'An officer cannot change the platform plan');
SELECT lives_ok(
  $$ UPDATE organizations SET contact_email = 'pr@alpha.test' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  'An officer can still edit ordinary organization fields');
SELECT throws_ok(
  $$ UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"stripe_connect":{"charges_enabled":true}}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', NULL, 'An officer cannot change the Stripe status the payment gate reads');
SELECT throws_ok(
  $$ UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"platform_suspended":false}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', NULL, 'An officer cannot change platform suspension');
SELECT lives_ok(
  $$ UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || '{"late_fee_amount":25}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  'An officer can still change ordinary settings');
SELECT throws_ok(
  $$ UPDATE organizations SET invite_code = 'HIJACKED' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', NULL, 'A non-admin officer cannot change the invite code');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT throws_ok(
  $$ INSERT INTO member_profiles (org_id, user_id, full_name, email)
     VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000001', 'Planted', 'x@test.local') $$,
  '42501', NULL, 'An officer cannot link a roster entry to a user outside the chapter');
SELECT lives_ok(
  $$ INSERT INTO member_profiles (org_id, full_name, email)
     VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Invited Later', 'invited@test.local') $$,
  'An officer can still add an unlinked roster entry');
DELETE FROM org_members WHERE id = 'a1000000-0000-0000-0000-000000000004';
SELECT is((SELECT count(*) FROM org_members WHERE id = 'a1000000-0000-0000-0000-000000000004'), 1::bigint,
  'Membership rows cannot be deleted from a user session');
SELECT throws_ok(
  $$ UPDATE org_members SET role = 'owner' WHERE id = 'a1000000-0000-0000-0000-000000000003' $$,
  '42501', NULL, 'An officer cannot promote themselves to owner');

SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT lives_ok(
  $$ UPDATE org_members SET role = 'secretary' WHERE id = 'a1000000-0000-0000-0000-000000000004' $$,
  'A president can change a member''s role');
SELECT throws_ok(
  $$ UPDATE org_members SET role = 'owner' WHERE id = 'a1000000-0000-0000-0000-000000000004' $$,
  '42501', NULL, 'A president cannot grant the owner role');
SELECT throws_ok(
  $$ UPDATE org_members SET status = 'removed' WHERE id = 'a1000000-0000-0000-0000-000000000001' $$,
  '42501', NULL, 'A president cannot remove the owner');
SELECT lives_ok(
  $$ UPDATE organizations SET invite_code = 'ROTATED1' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  'A president can rotate the invite code');

-- ── 4. Removed officers lose access ──────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is(is_org_officer('aaaaaaaa-0000-0000-0000-000000000000'), false, 'A removed treasurer is no longer an officer');
SELECT is((SELECT count(*) FROM payments), 0::bigint, 'A removed treasurer cannot read payments');
UPDATE org_members SET status = 'active', role = 'owner' WHERE id = 'a1000000-0000-0000-0000-000000000005';
UPDATE member_profiles SET full_name = 'zombie' WHERE user_id = 'a0000000-0000-0000-0000-000000000005';
RESET ROLE;
SELECT is((SELECT full_name FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000005'), 'Removed Treasurer',
  'A removed member cannot edit their old roster entry');
SELECT throws_ok(
  $$ SELECT join_org_by_invite_code('a0000000-0000-0000-0000-000000000005', 'ROTATED1') $$,
  'P0001', 'membership_removed', 'A removed member cannot rejoin with the invite code');
SELECT is((SELECT status::text || '/' || role FROM org_members WHERE id = 'a1000000-0000-0000-0000-000000000005'),
  'removed/general_member', 'A removed member cannot reactivate or promote themselves');
SET LOCAL ROLE authenticated;

-- ── 5. Leaving ───────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT lives_ok(
  $$ UPDATE org_members SET status = 'removed' WHERE id = 'a1000000-0000-0000-0000-000000000003' $$,
  'A member can leave their chapter');

SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok(
  $$ UPDATE org_members SET status = 'removed' WHERE id = 'a1000000-0000-0000-0000-000000000001' $$,
  '42501', NULL, 'The last owner cannot leave');

RESET ROLE;
SELECT is((SELECT role FROM org_members WHERE id = 'a1000000-0000-0000-0000-000000000003'), 'general_member',
  'Leaving resets the role, so a later re-join does not restore officer access');

-- ── 6. Server-side join and notification links ───────────────
SELECT lives_ok(
  $$ SELECT join_org_by_invite_code('c0000000-0000-0000-0000-000000000001', 'rotated1') $$,
  'A new user can join with the invite code (server call)');
SELECT is((SELECT role || '/' || status::text FROM org_members
           WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000' AND user_id = 'c0000000-0000-0000-0000-000000000001'),
  'general_member/active', 'Joining creates an ordinary active member');
SELECT is((SELECT email FROM member_profiles
           WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000' AND user_id = 'c0000000-0000-0000-0000-000000000001'),
  'newcomer@test.local', 'Joining creates the roster entry with the account email');
SELECT lives_ok(
  $$ SELECT join_org_by_invite_code('a0000000-0000-0000-0000-000000000001', 'ROTATED1') $$,
  'An existing member re-entering the code is a no-op');
SELECT is((SELECT role FROM org_members WHERE id = 'a1000000-0000-0000-0000-000000000001'), 'owner',
  'Re-entering the code does not reset an existing role');
SELECT throws_ok(
  $$ INSERT INTO notifications (user_id, type, title, link)
     VALUES ('a0000000-0000-0000-0000-000000000001', 'x', 'x', 'https://evil.example/x') $$,
  '23514', NULL, 'Notification links must be in-app paths');
SELECT throws_ok(
  $$ INSERT INTO notifications (user_id, type, title, link)
     VALUES ('a0000000-0000-0000-0000-000000000001', 'x', 'x', 'javascript:alert(1)') $$,
  '23514', NULL, 'Script links are rejected');

SELECT * FROM finish();
ROLLBACK;
