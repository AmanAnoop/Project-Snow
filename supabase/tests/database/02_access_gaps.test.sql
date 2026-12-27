-- Agent 02: who can change chapter settings and see, add, change or delete
-- charges (migrations 095-098). Every check goes straight to the database as
-- the person. Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- One person per role; the last two digits of the ids match.
-- 01 owner, 02 president, 03 vice president, 04 treasurer, 05 advisor,
-- 06 PR chair, 07 standards chair, 08 coach, 09 captain, 10 travel
-- coordinator, 11 and 12 members, 13 a treasurer who was invited, not joined.
INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'p01@test.local'),
  ('a0000000-0000-0000-0000-000000000002', 'p02@test.local'),
  ('a0000000-0000-0000-0000-000000000003', 'p03@test.local'),
  ('a0000000-0000-0000-0000-000000000004', 'p04@test.local'),
  ('a0000000-0000-0000-0000-000000000005', 'p05@test.local'),
  ('a0000000-0000-0000-0000-000000000006', 'p06@test.local'),
  ('a0000000-0000-0000-0000-000000000007', 'p07@test.local'),
  ('a0000000-0000-0000-0000-000000000008', 'p08@test.local'),
  ('a0000000-0000-0000-0000-000000000009', 'p09@test.local'),
  ('a0000000-0000-0000-0000-000000000010', 'p10@test.local'),
  ('a0000000-0000-0000-0000-000000000011', 'p11@test.local'),
  ('a0000000-0000-0000-0000-000000000012', 'p12@test.local'),
  ('a0000000-0000-0000-0000-000000000013', 'p13@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'club_sports', 'ALPHA123', 'alphaslug', '{"reimbursement_exec_threshold": 250}');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000002', 'president', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000003', 'vice_president', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'treasurer', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000005', 'advisor', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'pr_chair', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000007', 'standards_chair', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000008', 'coach', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000009', 'captain', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000010', 'travel_coordinator', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000011', 'general_member', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000012', 'general_member', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000013', 'treasurer', 'pending_invite');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2000000-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'Person 06', 'p06@test.local'),
  ('a2000000-0000-0000-0000-000000000011', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000011', 'Person 11', 'p11@test.local'),
  ('a2000000-0000-0000-0000-000000000012', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000012', 'Person 12', 'p12@test.local'),
  ('a2000000-0000-0000-0000-000000000020', 'aaaaaaaa-0000-0000-0000-000000000000', NULL, 'No account', 'p20@test.local');
INSERT INTO payment_items (id, org_id, title, category, amount) VALUES
  ('a5000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'Fall dues', 'dues', 100);
-- 11 owes 100, 12 has paid 40 of 200, 20 owes 30: 330 charged, 290 open.
INSERT INTO payments (id, org_id, member_id, payment_item_id, amount, paid_amount, status, parent_pay_token, parent_email, notes) VALUES
  ('a4000000-0000-0000-0000-000000000011', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 'a5000000-0000-0000-0000-000000000001', 100, 0, 'pending', 'token-11', 'parent11@test.local', 'private 11'),
  ('a4000000-0000-0000-0000-000000000012', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000012', 'a5000000-0000-0000-0000-000000000001', 200, 40, 'partial', 'token-12', 'parent12@test.local', 'private 12'),
  ('a4000000-0000-0000-0000-000000000020', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000020', 'a5000000-0000-0000-0000-000000000001', 30, 0, 'pending', 'token-20', 'parent20@test.local', 'private 20');

SET LOCAL ROLE authenticated;

-- ── 1. Settings and the reimbursement limit ─────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 9000}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
UPDATE organizations SET contact_email = 'taken@test.local' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'reimbursement_exec_threshold' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '250', 'treasurer cannot change the reimbursement limit');
SELECT is((SELECT contact_email FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), NULL, 'treasurer cannot change chapter settings');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 9000}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
UPDATE organizations SET contact_email = 'taken@test.local' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'reimbursement_exec_threshold' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '250', 'PR chair cannot change the reimbursement limit');
SELECT is((SELECT contact_email FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), NULL, 'PR chair cannot change chapter settings');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 9000}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
UPDATE organizations SET contact_email = 'taken@test.local' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'reimbursement_exec_threshold' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '250', 'standards chair cannot change the reimbursement limit');
SELECT is((SELECT contact_email FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), NULL, 'standards chair cannot change chapter settings');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 9000}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
UPDATE organizations SET contact_email = 'taken@test.local' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'reimbursement_exec_threshold' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '250', 'coach cannot change the reimbursement limit');
SELECT is((SELECT contact_email FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), NULL, 'coach cannot change chapter settings');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 9000}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
UPDATE organizations SET contact_email = 'taken@test.local' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'reimbursement_exec_threshold' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '250', 'captain cannot change the reimbursement limit');
SELECT is((SELECT contact_email FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), NULL, 'captain cannot change chapter settings');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 9000}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
UPDATE organizations SET contact_email = 'taken@test.local' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'reimbursement_exec_threshold' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '250', 'member cannot change the reimbursement limit');
SELECT is((SELECT contact_email FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), NULL, 'member cannot change chapter settings');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT throws_ok($$ UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 9000}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', 'Only the owner or president can change the reimbursement limit.', 'vice president cannot change the reimbursement limit');
SELECT throws_ok($$ UPDATE organizations SET settings = settings - 'reimbursement_exec_threshold' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', NULL, 'vice president cannot remove the limit either');
UPDATE organizations SET settings = settings || '{"late_fee_amount": 3}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'late_fee_amount' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '3', 'vice president can change other settings');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT throws_ok($$ UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 9000}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', 'Only the owner or president can change the reimbursement limit.', 'advisor cannot change the reimbursement limit');
SELECT throws_ok($$ UPDATE organizations SET settings = settings - 'reimbursement_exec_threshold' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$,
  '42501', NULL, 'advisor cannot remove the limit either');
UPDATE organizations SET settings = settings || '{"late_fee_amount": 5}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'late_fee_amount' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '5', 'advisor can change other settings');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 300}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'reimbursement_exec_threshold' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '300', 'owner can change the reimbursement limit');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
UPDATE organizations SET settings = settings || '{"reimbursement_exec_threshold": 400}'::jsonb WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000';
SELECT is((SELECT settings ->> 'reimbursement_exec_threshold' FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000'), '400', 'president can change the reimbursement limit');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is(is_org_admin('aaaaaaaa-0000-0000-0000-000000000000'), false, 'the vice president still does not manage member roles');

-- ── 2. Reading charges ──────────────────────────────────────
-- (charges in the table, charges in the view, parent links seen, total charged)
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '3/3/6/330', 'owner sees exactly what they should');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '3/3/6/330', 'president sees exactly what they should');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '3/3/6/330', 'vice president sees exactly what they should');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '3/3/6/330', 'treasurer sees exactly what they should');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '0/3/0/330', 'advisor sees exactly what they should');
SELECT is(can_view_org_payments('aaaaaaaa-0000-0000-0000-000000000000'), true, 'advisor: whether to show chapter-wide dues');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '0/3/0/330', 'coach sees exactly what they should');
SELECT is(can_view_org_payments('aaaaaaaa-0000-0000-0000-000000000000'), true, 'coach: whether to show chapter-wide dues');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '0/3/0/330', 'captain sees exactly what they should');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '1/1/2/100', 'member sees exactly what they should');
SELECT is(can_view_org_payments('aaaaaaaa-0000-0000-0000-000000000000'), false, 'member: whether to show chapter-wide dues');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '1/1/2/200', 'other member sees exactly what they should');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '0/0/0/0', 'PR chair sees exactly what they should');
SELECT is(can_view_org_payments('aaaaaaaa-0000-0000-0000-000000000000'), false, 'PR chair: whether to show chapter-wide dues');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '0/0/0/0', 'standards chair sees exactly what they should');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '0/0/0/0', 'travel coordinator sees exactly what they should');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000013","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM payments) || '/' || (SELECT count(*) FROM payment_charges) || '/' || (SELECT count(parent_pay_token) + count(parent_email) FROM payment_charges) || '/' || (SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')),
  '0/0/0/0', 'invited treasurer sees exactly what they should');
SELECT is(can_view_org_payments('aaaaaaaa-0000-0000-0000-000000000000'), false, 'invited treasurer: whether to show chapter-wide dues');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT parent_pay_token FROM payment_charges), 'token-11', 'a member can use their own parent link');

SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
SELECT is((SELECT count(notes) FROM payment_charges), 0::bigint, 'a coach does not see private notes on charges');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(notes) FROM payment_charges), 3::bigint, 'a treasurer sees the notes');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT throws_ok($$ UPDATE member_profiles SET user_id = 'a0000000-0000-0000-0000-000000000006' WHERE id = 'a2000000-0000-0000-0000-000000000011' $$,
  '42501', NULL, 'a PR chair cannot link another member''s roster entry to themselves to read its charges');
SELECT throws_ok($$ UPDATE member_profiles SET user_id = 'a0000000-0000-0000-0000-000000000006' WHERE id = 'a2000000-0000-0000-0000-000000000020' $$,
  '42501', NULL, 'a PR chair cannot link an unlinked roster entry to themselves to read its charges');
SELECT is((SELECT count(*) FROM payments) + (SELECT count(*) FROM payment_charges), 0::bigint, 'and still sees no charges');
SELECT lives_ok($$ UPDATE member_profiles SET phone = '+15555550111' WHERE id = 'a2000000-0000-0000-0000-000000000011' $$, 'an officer can still edit a roster entry');

-- ── 3. Adding, changing and deleting charges ────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT throws_ok($$ INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, '42501', NULL, 'advisor cannot add a charge');
SELECT throws_ok($$ INSERT INTO payment_items (org_id, title, amount) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Extra', 10) $$, '42501', NULL, 'advisor cannot add a charge type');
UPDATE payments SET amount = 1;
DELETE FROM payments;
UPDATE payment_items SET amount = 1;
DELETE FROM payment_items;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT throws_ok($$ INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, '42501', NULL, 'PR chair cannot add a charge');
SELECT throws_ok($$ INSERT INTO payment_items (org_id, title, amount) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Extra', 10) $$, '42501', NULL, 'PR chair cannot add a charge type');
UPDATE payments SET amount = 1;
DELETE FROM payments;
UPDATE payment_items SET amount = 1;
DELETE FROM payment_items;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
SELECT throws_ok($$ INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, '42501', NULL, 'standards chair cannot add a charge');
SELECT throws_ok($$ INSERT INTO payment_items (org_id, title, amount) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Extra', 10) $$, '42501', NULL, 'standards chair cannot add a charge type');
UPDATE payments SET amount = 1;
DELETE FROM payments;
UPDATE payment_items SET amount = 1;
DELETE FROM payment_items;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
SELECT throws_ok($$ INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, '42501', NULL, 'coach cannot add a charge');
SELECT throws_ok($$ INSERT INTO payment_items (org_id, title, amount) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Extra', 10) $$, '42501', NULL, 'coach cannot add a charge type');
UPDATE payments SET amount = 1;
DELETE FROM payments;
UPDATE payment_items SET amount = 1;
DELETE FROM payment_items;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
SELECT throws_ok($$ INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, '42501', NULL, 'captain cannot add a charge');
SELECT throws_ok($$ INSERT INTO payment_items (org_id, title, amount) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Extra', 10) $$, '42501', NULL, 'captain cannot add a charge type');
UPDATE payments SET amount = 1;
DELETE FROM payments;
UPDATE payment_items SET amount = 1;
DELETE FROM payment_items;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT throws_ok($$ INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, '42501', NULL, 'travel coordinator cannot add a charge');
SELECT throws_ok($$ INSERT INTO payment_items (org_id, title, amount) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Extra', 10) $$, '42501', NULL, 'travel coordinator cannot add a charge type');
UPDATE payments SET amount = 1;
DELETE FROM payments;
UPDATE payment_items SET amount = 1;
DELETE FROM payment_items;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT throws_ok($$ INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, '42501', NULL, 'member cannot add a charge');
SELECT throws_ok($$ INSERT INTO payment_items (org_id, title, amount) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Extra', 10) $$, '42501', NULL, 'member cannot add a charge type');
UPDATE payments SET amount = 1;
DELETE FROM payments;
UPDATE payment_items SET amount = 1;
DELETE FROM payment_items;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000013","role":"authenticated"}', true);
SELECT throws_ok($$ INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, '42501', NULL, 'invited treasurer cannot add a charge');
SELECT throws_ok($$ INSERT INTO payment_items (org_id, title, amount) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Extra', 10) $$, '42501', NULL, 'invited treasurer cannot add a charge type');
UPDATE payments SET amount = 1;
DELETE FROM payments;
UPDATE payment_items SET amount = 1;
DELETE FROM payment_items;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000008","role":"authenticated"}', true);
SELECT throws_ok($$ UPDATE payment_charges SET amount = 1 $$, '42501', NULL, 'the view cannot be used to change a charge');
SELECT throws_ok($$ DELETE FROM payment_charges $$, '42501', NULL, 'the view cannot be used to delete a charge');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT throws_ok($$ DELETE FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000020' $$,
  '42501', 'Only finance officers can delete a charge.', 'a PR chair cannot delete a charge by deleting the roster entry');
RESET ROLE;
SELECT is((SELECT count(*) || '/' || sum(amount)::int FROM payments WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000'), '3/330', 'after all of that no charge was changed or deleted');
SELECT is((SELECT count(*) || '/' || sum(amount)::int FROM payment_items WHERE org_id = 'aaaaaaaa-0000-0000-0000-000000000000'), '1/100', 'and neither was the charge type');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is((SELECT count(*) FROM payments), 0::bigint, 'signed-out visitors see no charges');
SELECT throws_ok($$ SELECT * FROM payment_charges $$, '42501', NULL, 'signed-out visitors cannot open the view');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT lives_ok($$ INSERT INTO payments (id, org_id, member_id, amount, paid_amount, status) VALUES ('a4000000-0000-0000-0000-000000000030', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 10, 0, 'pending') $$, 'a treasurer can add a charge');
UPDATE payments SET amount = 15 WHERE id = 'a4000000-0000-0000-0000-000000000030';
SELECT is((SELECT amount FROM payments WHERE id = 'a4000000-0000-0000-0000-000000000030'), 15.00, 'a treasurer can change a charge');
DELETE FROM payments WHERE id = 'a4000000-0000-0000-0000-000000000030';
SELECT is((SELECT count(*) FROM payments WHERE id = 'a4000000-0000-0000-0000-000000000030'), 0::bigint, 'a treasurer can delete a charge nobody has paid');
SELECT throws_ok($$ DELETE FROM payments WHERE id = 'a4000000-0000-0000-0000-000000000012' $$,
  'P0001', 'This charge has money recorded, so it can''t be deleted.', 'a treasurer cannot delete a charge with money recorded');
SELECT throws_ok($$ DELETE FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000012' $$,
  'P0001', NULL, 'nor by deleting the roster entry');

-- ── 4. Trips, fines and rent still work (written by the server) ──
RESET ROLE;
INSERT INTO standards_cases (id, org_id, respondent_id, case_type, description, status) VALUES
  ('a9100000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 'attendance', 'Missed chapter', 'resolved');
INSERT INTO housing_rooms (id, org_id, room_number, monthly_rent) VALUES
  ('a9200000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', '1', 500);
INSERT INTO housing_assignments (id, room_id, member_id, move_in) VALUES
  ('a9300000-0000-0000-0000-000000000001', 'a9200000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000012', '2027-01-01');
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT lives_ok($$ INSERT INTO payments (id, org_id, member_id, amount, status, notes) VALUES
  ('a4000000-0000-0000-0000-000000000040', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 25, 'pending', 'Standards fine') $$, 'the server can charge a fine');
SELECT lives_ok($$ INSERT INTO payments (org_id, member_id, amount, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000011', 120, 'pending') $$, 'the server can charge a trip');
SELECT lives_ok($$ INSERT INTO payments (org_id, member_id, amount, status, housing_assignment_id, rent_period) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000012', 500, 'pending', 'a9300000-0000-0000-0000-000000000001', '2027-01') $$, 'the server can charge rent');
SELECT is((SELECT charged::int FROM org_finance_summary('aaaaaaaa-0000-0000-0000-000000000000')), 975, 'the server''s total covers every charge');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
SELECT lives_ok($$ INSERT INTO sanction_obligations (org_id, case_id, member_id, kind, description, amount, payment_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a9100000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000011', 'fine', 'Missed chapter', 25, 'a4000000-0000-0000-0000-000000000040') $$,
  'a standards chair can record the fine on the case');
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT lives_ok($$ UPDATE payments SET paid_amount = 25, status = 'paid', paid_at = now() WHERE id = 'a4000000-0000-0000-0000-000000000040' $$, 'a treasurer can record the fine as paid');
RESET ROLE;
SELECT is((SELECT status FROM sanction_obligations WHERE payment_id = 'a4000000-0000-0000-0000-000000000040'), 'done', 'a paid fine still completes the obligation');

-- Removing a whole chapter on the server still works, paid charges included.
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT lives_ok($$ DELETE FROM organizations WHERE id = 'aaaaaaaa-0000-0000-0000-000000000000' $$, 'the server can still remove a chapter');

SELECT * FROM finish();
ROLLBACK;
