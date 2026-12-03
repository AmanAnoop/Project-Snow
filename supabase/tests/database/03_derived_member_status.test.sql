-- Derived roster fields (migration 065). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'ALPHA123', 'alphaslug');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a2000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'One', 'one@test.local'),
  ('a2000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'Two', 'two@test.local');

SELECT is((SELECT payment_status FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000001'), 'current', 'new member starts current');

INSERT INTO payments (id, org_id, member_id, amount, paid_amount, status, due_date) VALUES
  ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000001', 600, 0, 'pending', CURRENT_DATE + 10);
SELECT is((SELECT payment_status FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000001'), 'current', 'a charge that is not yet due leaves the member current');

UPDATE payments SET status = 'overdue' WHERE id = 'a4000000-0000-0000-0000-000000000001';
SELECT is((SELECT payment_status FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000001'), 'overdue', 'an overdue charge marks the member overdue');
SELECT is((SELECT payment_status FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000002'), 'current', 'other members are unaffected');

UPDATE payments SET status = 'paid', paid_amount = 600 WHERE id = 'a4000000-0000-0000-0000-000000000001';
SELECT is((SELECT payment_status FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000001'), 'current', 'paying the charge makes the member current again');

INSERT INTO payments (id, org_id, member_id, amount, paid_amount, status, due_date) VALUES
  ('a4000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000001', 100, 40, 'partial', CURRENT_DATE - 3);
SELECT is((SELECT payment_status FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000001'), 'overdue', 'a past-due partial payment marks the member overdue');
DELETE FROM payments WHERE id = 'a4000000-0000-0000-0000-000000000002';
SELECT is((SELECT payment_status FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000001'), 'current', 'deleting the charge clears it');

-- attendance: two tracked events; One attends both, Two attends one
INSERT INTO events (id, org_id, title, starts_at) VALUES
  ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'Past 1', now() - interval '10 days'),
  ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'Past 2', now() - interval '5 days'),
  ('a3000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000000', 'Untracked', now() - interval '2 days');
SELECT is((SELECT attendance_rate FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000002'), 100, 'attendance is 100 before anything is tracked');
INSERT INTO event_rsvps (event_id, member_id, status, checked_in) VALUES
  ('a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000001', 'going', true),
  ('a3000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000001', 'going', true),
  ('a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000002', 'going', true),
  ('a3000000-0000-0000-0000-000000000002', 'a2000000-0000-0000-0000-000000000002', 'going', false);
SELECT is((SELECT attendance_rate FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000001'), 100, 'attended both tracked events = 100');
SELECT is((SELECT attendance_rate FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000002'), 50, 'attended one of two = 50; an event nobody checked in to is not counted');
UPDATE event_rsvps SET checked_in = true WHERE event_id = 'a3000000-0000-0000-0000-000000000002' AND member_id = 'a2000000-0000-0000-0000-000000000002';
SELECT is((SELECT attendance_rate FROM member_profiles WHERE id = 'a2000000-0000-0000-0000-000000000002'), 100, 'a later check-in updates the rate');

SELECT * FROM finish();
ROLLBACK;
