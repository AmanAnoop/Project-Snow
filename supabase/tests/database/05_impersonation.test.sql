-- Support sessions end on their own (migration 068). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'admin@test.local'),
  ('a0000000-0000-0000-0000-000000000004', 'member-a@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'ALPHA123', 'alphaslug'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'Beta',  'fraternity', 'BETA1234', 'betaslug');
INSERT INTO org_members (id, org_id, user_id, role, status) VALUES
  ('d1000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000001', 'advisor', 'active'),
  ('d1000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000000', 'd0000000-0000-0000-0000-000000000001', 'advisor', 'active');
-- A: expired session that created its membership. B: a real, pre-existing membership the session only borrowed.
INSERT INTO platform_impersonation_sessions (admin_user_id, org_id, membership_id, created_membership, expires_at) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'd1000000-0000-0000-0000-000000000001', true,  now() - interval '1 minute'),
  ('d0000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000000', 'd1000000-0000-0000-0000-000000000002', false, now() + interval '30 minutes');

SELECT is(end_impersonation_sessions(), 1, 'cleanup ends only the expired session');
SELECT is((SELECT count(*) FROM org_members WHERE id = 'd1000000-0000-0000-0000-000000000001'), 0::bigint, 'the temporary membership is removed when the session expires');
SELECT is((SELECT count(*) FROM org_members WHERE id = 'd1000000-0000-0000-0000-000000000002'), 1::bigint, 'an unexpired session is left alone');
SELECT is((SELECT count(*) FROM audit_logs WHERE action = 'platform_impersonate_stop' AND org_id = 'aaaaaaaa-0000-0000-0000-000000000000'), 1::bigint, 'the end of the session is logged');

SELECT is(end_impersonation_sessions('d0000000-0000-0000-0000-000000000001'), 1, 'stopping ends the admin''s open session');
SELECT is((SELECT count(*) FROM org_members WHERE id = 'd1000000-0000-0000-0000-000000000002'), 1::bigint, 'a membership the admin already had is not deleted');
SELECT is(end_impersonation_sessions(), 0, 'nothing left to end');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$SELECT end_impersonation_sessions()$$, '42501', NULL, 'members cannot call the cleanup function');
SELECT throws_ok($$SELECT count(*) FROM platform_impersonation_sessions$$, '42501', NULL, 'members cannot read support sessions');
SELECT throws_ok($$SELECT count(*) FROM sms_opt_outs$$, '42501', NULL, 'members cannot read the SMS opt-out list');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
