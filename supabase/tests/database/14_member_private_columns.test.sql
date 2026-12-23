-- Agent 14, migration 218: private member columns are not readable from the
-- table by signed-in people. Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('d1000000-0000-0000-0000-000000000001', 'officer@test.local', now()),
  ('d1000000-0000-0000-0000-000000000002', 'member@test.local', now());
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('d1111111-0000-0000-0000-000000000000', 'Delta', 'fraternity', 'DELTA999', 'deltaslug9');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('d1111111-0000-0000-0000-000000000000', 'd1000000-0000-0000-0000-000000000001', 'treasurer', 'active'),
  ('d1111111-0000-0000-0000-000000000000', 'd1000000-0000-0000-0000-000000000002', 'general_member', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, phone, emergency_contact_phone, notes) VALUES
  ('d1200000-0000-0000-0000-000000000001', 'd1111111-0000-0000-0000-000000000000', 'd1000000-0000-0000-0000-000000000001', 'Officer', 'officer@test.local', '555-0001', '555-9001', NULL),
  ('d1200000-0000-0000-0000-000000000002', 'd1111111-0000-0000-0000-000000000000', 'd1000000-0000-0000-0000-000000000002', 'Member', 'member@test.local', '555-0002', '555-9002', 'note');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"d1000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT full_name FROM member_profiles WHERE id = 'd1200000-0000-0000-0000-000000000001'), 'Officer', 'a member still reads names');
SELECT throws_ok($$SELECT phone FROM member_profiles WHERE id = 'd1200000-0000-0000-0000-000000000001'$$, '42501', NULL,
  'a member cannot read another member''s phone from the table');
SELECT throws_ok($$SELECT emergency_contact_phone FROM member_profiles$$, '42501', NULL, 'nor emergency contacts');
SELECT throws_ok($$SELECT notes FROM member_profiles$$, '42501', NULL, 'nor officer notes');
SELECT throws_ok($$SELECT * FROM member_profiles$$, '42501', NULL, 'select * is refused, so private columns cannot slip out');
SELECT is((SELECT phone FROM public.my_member_profile('d1111111-0000-0000-0000-000000000000')), '555-0002', 'their own phone comes through my_member_profile');
SELECT lives_ok($$UPDATE member_profiles SET phone = '555-1111' WHERE user_id = 'd1000000-0000-0000-0000-000000000002'$$,
  'a member still updates their own phone');

SELECT set_config('request.jwt.claims', '{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$SELECT phone FROM member_profiles$$, '42501', NULL, 'officers read private details through the function, not the table');
SELECT is((SELECT count(*) FROM public.member_private_details('d1111111-0000-0000-0000-000000000000')), 2::bigint, 'through the function they get every row');

RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT full_name FROM member_profiles$$, '42501', NULL, 'signed-out visitors read nothing');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
