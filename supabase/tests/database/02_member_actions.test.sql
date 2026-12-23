-- What a member may do inside their own chapter (migration 064).
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- Chapter A: owner (…01), social chair (…03), member (…04), second member (…06). Chapter B: member (b…02).
INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'owner-a@test.local'),
  ('a0000000-0000-0000-0000-000000000003', 'social-a@test.local'),
  ('a0000000-0000-0000-0000-000000000004', 'member-a@test.local'),
  ('a0000000-0000-0000-0000-000000000006', 'member2-a@test.local'),
  ('b0000000-0000-0000-0000-000000000002', 'member-b@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'ALPHA123', 'alphaslug'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'Beta',  'fraternity', 'BETA1234', 'betaslug');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000003', 'social_chair', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'general_member', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002', 'general_member', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000003', 'Social A', 'sociala@test.local'),
  ('a2000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'Member A', 'membera@test.local'),
  ('a2000000-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'Member A2', 'membera2@test.local'),
  ('b2000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002', 'Member B', 'memberb@test.local');
INSERT INTO events (id, org_id, title, starts_at) VALUES
  ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'Alpha mixer', now() + interval '3 days');
INSERT INTO payments (id, org_id, member_id, amount, paid_amount, status) VALUES
  ('a4000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000003', 600, 0, 'pending');
INSERT INTO chat_rooms (id, org_id, name, room_type, created_by) VALUES
  ('a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'Exec', 'group', 'a0000000-0000-0000-0000-000000000001'),
  ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'General', 'group', 'a0000000-0000-0000-0000-000000000001');
INSERT INTO chat_room_members (room_id, org_id, user_id, timeout_until) VALUES
  ('a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', NULL),
  ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', NULL),
  ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', NULL),
  ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', now() + interval '1 hour');
INSERT INTO chat_messages (id, room_id, org_id, sender_id, body) VALUES
  ('a7000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'exec only');

-- ── Member A (general member) ────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);

SELECT lives_ok($$SELECT count(*) FROM chat_room_members$$, 'chat membership can be read without a recursion error');
SELECT is((SELECT count(*) FROM chat_rooms), 1::bigint, 'member sees only the rooms they belong to');
SELECT is((SELECT count(*) FROM chat_messages), 0::bigint, 'member cannot read messages in a room they are not in');
SELECT throws_ok($$INSERT INTO chat_room_members (room_id, org_id, user_id) VALUES ('a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004')$$,
  '42501', NULL, 'member cannot add themselves to a private room');
SELECT throws_ok($$INSERT INTO chat_messages (room_id, org_id, sender_id, body) VALUES ('a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'hi')$$,
  '42501', NULL, 'member cannot post in a room they are not in');
SELECT lives_ok($$INSERT INTO chat_messages (room_id, org_id, sender_id, body) VALUES ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'hi')$$,
  'member can post in their own room');
SELECT throws_ok($$INSERT INTO chat_messages (room_id, org_id, sender_id, body) VALUES ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'spoof')$$,
  '42501', NULL, 'member cannot post as someone else');
SELECT lives_ok($$UPDATE chat_room_members SET muted = true WHERE room_id = 'a6000000-0000-0000-0000-000000000002' AND user_id = 'a0000000-0000-0000-0000-000000000004'$$,
  'member can mute their own room');
SELECT lives_ok($$INSERT INTO chat_rooms (id, org_id, name, room_type, dm_user_ids, created_by) VALUES ('a6000000-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000000', 'DM', 'dm', ARRAY['a0000000-0000-0000-0000-000000000004','a0000000-0000-0000-0000-000000000006']::uuid[], 'a0000000-0000-0000-0000-000000000004')$$,
  'member can start a DM');
SELECT lives_ok($$INSERT INTO chat_room_members (room_id, org_id, user_id) VALUES ('a6000000-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004'), ('a6000000-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006')$$,
  'DM creator can add the two participants');
SELECT throws_ok($$INSERT INTO chat_room_members (room_id, org_id, user_id) VALUES ('a6000000-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000003')$$,
  '42501', NULL, 'a third person cannot be added to a DM');
SELECT throws_ok($$INSERT INTO chat_room_members (room_id, org_id, user_id) VALUES ('a6000000-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002')$$,
  '42501', NULL, 'someone from another chapter cannot be added to a room');

-- points
SELECT throws_ok($$INSERT INTO member_point_entries (org_id, member_id, points, reason, entry_type) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000004', 500, 'self', 'earned')$$,
  '42501', NULL, 'member cannot award themselves points');
SELECT throws_ok($$INSERT INTO point_requests (org_id, member_id, points_requested, reason, status) VALUES ('bbbbbbbb-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000004', 5, 'x', 'pending')$$,
  '42501', NULL, 'member cannot file a point request against another chapter');

-- RSVP + check-in
SELECT lives_ok($$INSERT INTO event_rsvps (event_id, member_id, user_id, status) VALUES ('a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000004', 'going')$$,
  'member can RSVP');
UPDATE event_rsvps SET status = 'not_going' WHERE member_id = 'a2000000-0000-0000-0000-000000000004';
SELECT is((SELECT status::text FROM event_rsvps WHERE member_id = 'a2000000-0000-0000-0000-000000000004'), 'not_going', 'member can change their RSVP');
SELECT throws_ok($$UPDATE event_rsvps SET checked_in = true WHERE member_id = 'a2000000-0000-0000-0000-000000000004'$$,
  '42501', NULL, 'member cannot mark themselves checked in');
SELECT throws_ok($$INSERT INTO event_rsvps (event_id, member_id, status) VALUES ('a3000000-0000-0000-0000-000000000001', 'a2000000-0000-0000-0000-000000000006', 'going')$$,
  '42501', NULL, 'member cannot RSVP for someone else');

-- reimbursements
SELECT throws_ok($$INSERT INTO reimbursements (org_id, submitted_by, amount, category, description, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 900, 'other', 'x', 'approved')$$,
  '42501', NULL, 'member cannot file a reimbursement that is already approved');
SELECT lives_ok($$INSERT INTO reimbursements (id, org_id, submitted_by, amount, category, description, status, receipt_url) VALUES ('a8000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 40, 'other', 'pizza', 'submitted', 'aaaaaaaa-0000-0000-0000-000000000000/receipt.jpg')$$,
  'member can file a reimbursement');

-- ── Timed-out member ─────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT throws_ok($$INSERT INTO chat_messages (room_id, org_id, sender_id, body) VALUES ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'hi')$$,
  '42501', NULL, 'timed-out member cannot post');
SELECT throws_ok($$UPDATE chat_room_members SET timeout_until = NULL WHERE user_id = 'a0000000-0000-0000-0000-000000000006' AND room_id = 'a6000000-0000-0000-0000-000000000002'$$,
  '42501', NULL, 'timed-out member cannot lift their own timeout');

-- ── Member of chapter B ──────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM chat_rooms), 0::bigint, 'other chapter sees no rooms');
SELECT throws_ok($$INSERT INTO chat_room_members (room_id, org_id, user_id) VALUES ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002')$$,
  '42501', NULL, 'other chapter cannot join a room');
SELECT throws_ok($$INSERT INTO event_rsvps (event_id, member_id, status) VALUES ('a3000000-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000002', 'going')$$,
  '42501', NULL, 'other chapter cannot RSVP to an event');

-- ── Social chair (officer, not finance) ──────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
-- Since 096 the row is out of reach for changes, so nothing happens (no error).
UPDATE payments SET paid_amount = 600, status = 'paid' WHERE id = 'a4000000-0000-0000-0000-000000000003';
SELECT is((SELECT status::text || '/' || paid_amount FROM payments WHERE id = 'a4000000-0000-0000-0000-000000000003'),
  'pending/0.00', 'social chair cannot mark their own dues paid');
SELECT throws_ok($$INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000003', 50, 50, 'paid')$$,
  '42501', NULL, 'social chair cannot create an already-paid charge');
-- Changed on purpose by 096: trips, fines and rent are charged by the server.
SELECT throws_ok($$INSERT INTO payments (org_id, member_id, amount, paid_amount, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000004', 50, 0, 'pending')$$,
  '42501', NULL, 'non-finance officer cannot raise a charge directly');
UPDATE reimbursements SET status = 'approved' WHERE id = 'a8000000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT is((SELECT status::text FROM reimbursements WHERE id = 'a8000000-0000-0000-0000-000000000001'), 'submitted', 'social chair cannot approve a reimbursement');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE event_rsvps SET checked_in = true, checked_in_at = now() WHERE member_id = 'a2000000-0000-0000-0000-000000000004'$$,
  'officer can check a member in');
SELECT lives_ok($$INSERT INTO member_point_entries (org_id, member_id, points, reason, entry_type) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000004', 5, 'event', 'earned')$$,
  'officer can award points');
SELECT throws_ok($$INSERT INTO member_point_entries (org_id, member_id, points, reason, entry_type) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'b2000000-0000-0000-0000-000000000002', 5, 'x', 'earned')$$,
  '42501', NULL, 'officer cannot award points to another chapter''s member');

-- ── Owner (finance) ──────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE payments SET paid_amount = 600, status = 'paid' WHERE id = 'a4000000-0000-0000-0000-000000000003'$$,
  'finance officer can record a payment');
-- Approval goes through the treasurer step (migration 087): receipt on file, approver recorded.
UPDATE reimbursements SET treasurer_approved_at = now(), status = 'approved' WHERE id = 'a8000000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT is((SELECT status::text FROM reimbursements WHERE id = 'a8000000-0000-0000-0000-000000000001'), 'approved', 'finance officer can approve a reimbursement');
SELECT is((SELECT treasurer_approved_by FROM reimbursements WHERE id = 'a8000000-0000-0000-0000-000000000001'), 'a0000000-0000-0000-0000-000000000001'::uuid, 'the approval records who gave it');
SELECT is((SELECT checked_in FROM event_rsvps WHERE member_id = 'a2000000-0000-0000-0000-000000000004'), true, 'officer check-in persisted');

SELECT * FROM finish();
ROLLBACK;
