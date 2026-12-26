-- The overdue notice says what is left to pay (migration 246). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('a2460000-0000-0000-0000-000000000001', 'p246-1@test.local'), ('a2460000-0000-0000-0000-000000000002', 'p246-2@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES ('a246aaaa-0000-0000-0000-000000000000', 'Notices', 'fraternity', 'A246ONE1', 'a246-one');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'a246aaaa-0000-0000-0000-000000000000', id, 'general_member', 'active' FROM auth.users WHERE email LIKE 'p246-%';
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2462000-0000-0000-0000-000000000001', 'a246aaaa-0000-0000-0000-000000000000', 'a2460000-0000-0000-0000-000000000001', 'Part paid', 'p246-1@test.local'),
  ('a2462000-0000-0000-0000-000000000002', 'a246aaaa-0000-0000-0000-000000000000', 'a2460000-0000-0000-0000-000000000002', 'Not paid', 'p246-2@test.local');
INSERT INTO payments (org_id, member_id, amount, paid_amount, status, due_date) VALUES
  ('a246aaaa-0000-0000-0000-000000000000', 'a2462000-0000-0000-0000-000000000001', 500, 400, 'partial', '1997-01-01'),
  ('a246aaaa-0000-0000-0000-000000000000', 'a2462000-0000-0000-0000-000000000002', 1500, 0, 'pending', '1997-01-01');
DELETE FROM notifications WHERE org_id = 'a246aaaa-0000-0000-0000-000000000000';

-- The nightly job marks them overdue, which writes the notices.
SELECT is((SELECT marked FROM mark_overdue_dues_batch('1997-01-02')), 2, 'both charges are overdue');
SELECT is((SELECT body FROM notifications WHERE user_id = 'a2460000-0000-0000-0000-000000000001'),
  'You have $100.00 left to pay, and it is now overdue. Please pay as soon as possible.', 'someone who paid $400 of $500 is told $100');
SELECT is((SELECT body FROM notifications WHERE user_id = 'a2460000-0000-0000-0000-000000000002'),
  'You have $1,500.00 left to pay, and it is now overdue. Please pay as soon as possible.', 'someone who paid nothing is told the full amount');
SELECT is((SELECT marked FROM mark_overdue_dues_batch('1997-01-03')), 0, 'the next night marks nothing');
UPDATE payments SET notes = 'x' WHERE org_id = 'a246aaaa-0000-0000-0000-000000000000';
SELECT is((SELECT count(*) FROM notifications WHERE org_id = 'a246aaaa-0000-0000-0000-000000000000'), 2::bigint, 'and nobody is told twice');

-- Each person reads their own notice and nobody else's.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a2460000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM notifications), 1::bigint, 'a member reads only their own notice');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is((SELECT count(*) FROM notifications), 0::bigint, 'a signed-out person reads none');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
