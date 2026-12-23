-- Agent 05: messages and alerts (migrations 120-123).
-- Each rule is tried straight against the database as the person in question.
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- Chapter C: owner (…01), president (…02), vice president (…03), member (…04), member (…05).
-- Chapter D: member (…09).
INSERT INTO auth.users (id, email) VALUES
  ('c5000000-0000-0000-0000-000000000001', 'owner-c5@test.local'),
  ('c5000000-0000-0000-0000-000000000002', 'pres-c5@test.local'),
  ('c5000000-0000-0000-0000-000000000003', 'vp-c5@test.local'),
  ('c5000000-0000-0000-0000-000000000004', 'member-c5@test.local'),
  ('c5000000-0000-0000-0000-000000000005', 'member2-c5@test.local'),
  ('c5000000-0000-0000-0000-000000000009', 'member-d5@test.local');
UPDATE profiles SET full_name = 'Real Member' WHERE id = 'c5000000-0000-0000-0000-000000000004';
INSERT INTO organizations (id, name, type, invite_code) VALUES
  ('c5cccccc-0000-0000-0000-000000000000', 'Chapter C5', 'fraternity', 'CHAPC500'),
  ('c5dddddd-0000-0000-0000-000000000000', 'Chapter D5', 'fraternity', 'CHAPD500');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000002', 'president', 'active'),
  ('c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000003', 'vice_president', 'active'),
  ('c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000005', 'general_member', 'active'),
  ('c5dddddd-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000009', 'general_member', 'active');

-- ---------------------------------------------------------------- 1. live alerts
SELECT ok(EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'notifications'),
  'alerts are published for live updates');
INSERT INTO notifications (user_id, org_id, type, title) VALUES
  ('c5000000-0000-0000-0000-000000000004', 'c5cccccc-0000-0000-0000-000000000000', 'general', 'For member'),
  ('c5000000-0000-0000-0000-000000000005', 'c5cccccc-0000-0000-0000-000000000000', 'general', 'For member 2');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM notifications), 1::bigint, 'a member reads only their own alerts (live updates use the same rule)');
SELECT is((SELECT title FROM notifications), 'For member', 'and it is theirs');
RESET ROLE;

-- ---------------------------------------------------------------- 2. second-officer approval
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
INSERT INTO scheduled_messages (id, org_id, channel, body, audience, scheduled_for, status) VALUES
  ('c5100000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'sms', 'Meeting at 7', '{active}', now(), 'scheduled');
SELECT is((SELECT status FROM scheduled_messages WHERE id = 'c5100000-0000-0000-0000-000000000001'), 'pending_approval',
  'a text to the whole chapter waits for approval even when saved as scheduled');
SELECT is((SELECT created_by FROM scheduled_messages WHERE id = 'c5100000-0000-0000-0000-000000000001'), 'c5000000-0000-0000-0000-000000000001'::uuid,
  'the writer is recorded as the signed-in person');
SELECT throws_ok($$UPDATE scheduled_messages SET status = 'scheduled', approved_by = 'c5000000-0000-0000-0000-000000000001' WHERE id = 'c5100000-0000-0000-0000-000000000001'$$,
  '42501', NULL, 'the writer cannot approve their own text');
SELECT throws_ok($$UPDATE scheduled_messages SET status = 'sending' WHERE id = 'c5100000-0000-0000-0000-000000000001'$$,
  '42501', NULL, 'it cannot be pushed out without approval');
RESET ROLE;
SELECT is(claim_scheduled_message('c5100000-0000-0000-0000-000000000001'), false, 'the sending job cannot take a text that waits for approval');

-- A vice president (an officer without the permission to send texts).
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT throws_ok($$UPDATE scheduled_messages SET status = 'scheduled', approved_by = 'c5000000-0000-0000-0000-000000000003' WHERE id = 'c5100000-0000-0000-0000-000000000001'$$,
  '42501', NULL, 'an officer who may not send texts cannot approve');
SELECT throws_ok($$UPDATE scheduled_messages SET body = 'rewritten by a chair' WHERE id = 'c5100000-0000-0000-0000-000000000001'$$,
  '42501', NULL, 'or rewrite a waiting text');
SELECT throws_ok($$INSERT INTO scheduled_messages (org_id, channel, body, audience, scheduled_for) VALUES ('c5cccccc-0000-0000-0000-000000000000', 'sms', 'x', '{officers}', now())$$,
  '42501', NULL, 'an officer who may not send texts cannot queue one');
SELECT throws_ok($$INSERT INTO scheduled_messages (org_id, channel, body, audience, scheduled_for, is_emergency) VALUES ('c5cccccc-0000-0000-0000-000000000000', 'sms', 'x', '{active}', now(), true)$$,
  '42501', NULL, 'or send an emergency text');
SELECT lives_ok($$INSERT INTO scheduled_messages (org_id, channel, body, audience, scheduled_for) VALUES ('c5cccccc-0000-0000-0000-000000000000', 'announcement', 'x', '{all}', now() + interval '1 day')$$,
  'officers still schedule announcements');
RESET ROLE;

-- A member cannot see or approve.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM scheduled_messages WHERE org_id = 'c5cccccc-0000-0000-0000-000000000000'), 0::bigint, 'a member cannot see scheduled messages');
SELECT is(review_scheduled_message('c5100000-0000-0000-0000-000000000001', true, 'Meeting at 7', '{active}'), NULL, 'a member cannot approve through the approval function');
RESET ROLE;

-- The president approves (second officer with the permission).
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT throws_ok($$UPDATE scheduled_messages SET status = 'scheduled', approved_by = 'c5000000-0000-0000-0000-000000000002', body = 'my own words' WHERE id = 'c5100000-0000-0000-0000-000000000001'$$,
  '42501', NULL, 'the approver cannot change the text and approve it in one step');
SELECT throws_ok($$SELECT review_scheduled_message('c5100000-0000-0000-0000-000000000001', true)$$,
  '22023', NULL, 'an approval must name the text that was shown');
SELECT is(review_scheduled_message('c5100000-0000-0000-0000-000000000001', true, 'Meeting at 6', '{active}'), NULL,
  'an approval of words that have since changed approves nothing');
SELECT is(review_scheduled_message('c5100000-0000-0000-0000-000000000001', true, 'Meeting at 7', '{active}'), 'scheduled', 'a second officer who may send texts approves');
SELECT is((SELECT approved_by FROM scheduled_messages WHERE id = 'c5100000-0000-0000-0000-000000000001'), 'c5000000-0000-0000-0000-000000000002'::uuid, 'the approver is recorded');
SELECT isnt((SELECT approved_at FROM scheduled_messages WHERE id = 'c5100000-0000-0000-0000-000000000001'), NULL, 'with the time');
-- Changing the words after approval sends it back.
UPDATE scheduled_messages SET body = 'Meeting at 8' WHERE id = 'c5100000-0000-0000-0000-000000000001';
SELECT is((SELECT status FROM scheduled_messages WHERE id = 'c5100000-0000-0000-0000-000000000001'), 'pending_approval', 'changing an approved text needs a new approval');
SELECT is((SELECT approved_by FROM scheduled_messages WHERE id = 'c5100000-0000-0000-0000-000000000001'), NULL, 'and clears the old one');
SELECT is(review_scheduled_message('c5100000-0000-0000-0000-000000000001', true, 'Meeting at 8', '{active}'), 'scheduled', 'approved again');
SELECT throws_ok($$UPDATE scheduled_messages SET approval_required = false WHERE id = 'c5100000-0000-0000-0000-000000000001'$$,
  '42501', NULL, 'the approval rule cannot be switched off on a message');

-- A text to a smaller group needs no approval, and cannot be widened later.
INSERT INTO scheduled_messages (id, org_id, channel, body, audience, scheduled_for) VALUES
  ('c5100000-0000-0000-0000-000000000002', 'c5cccccc-0000-0000-0000-000000000000', 'sms', 'Officers only', '{officers}', now());
SELECT is((SELECT status FROM scheduled_messages WHERE id = 'c5100000-0000-0000-0000-000000000002'), 'scheduled', 'a text to officers goes without approval');
SELECT throws_ok($$UPDATE scheduled_messages SET audience = '{all}' WHERE id = 'c5100000-0000-0000-0000-000000000002'$$,
  '42501', NULL, 'and cannot be turned into a text to the whole chapter');
SELECT throws_ok($$UPDATE scheduled_messages SET audience = '{everyone}' WHERE id = 'c5100000-0000-0000-0000-000000000002'$$,
  '22023', NULL, 'or given an audience the system does not know');
SELECT throws_ok($$INSERT INTO scheduled_messages (org_id, channel, body, audience, scheduled_for) VALUES ('c5cccccc-0000-0000-0000-000000000000', 'sms', 'x', '{}', now())$$,
  '22023', NULL, 'a text with no audience is refused');
SELECT throws_ok($$INSERT INTO scheduled_messages (org_id, channel, body, audience, scheduled_for) VALUES ('c5cccccc-0000-0000-0000-000000000000', 'sms', 'x', '{officers,all}', now())$$,
  '22023', NULL, 'and so is a text with two audiences');
SELECT ok(is_chapter_wide_text('sms', '{ALL}'), 'an unknown audience counts as the whole chapter');
SELECT throws_ok($$UPDATE scheduled_messages SET channel = 'email' WHERE id = 'c5100000-0000-0000-0000-000000000002'$$,
  '42501', NULL, 'a message cannot switch between text, email and announcement');

-- Emergency: no approval, always logged.
INSERT INTO scheduled_messages (id, org_id, channel, body, audience, scheduled_for, is_emergency) VALUES
  ('c5100000-0000-0000-0000-000000000003', 'c5cccccc-0000-0000-0000-000000000000', 'sms', 'Shelter in place', '{active}', now(), true);
SELECT is((SELECT status FROM scheduled_messages WHERE id = 'c5100000-0000-0000-0000-000000000003'), 'scheduled', 'an emergency text goes without approval');
SELECT throws_ok($$UPDATE scheduled_messages SET body = 'something else' WHERE id = 'c5100000-0000-0000-0000-000000000003'$$,
  '42501', NULL, 'an emergency text cannot be changed after it is logged');
RESET ROLE;
-- A text to the whole chapter saved before approval existed can still be cancelled.
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO scheduled_messages (id, org_id, channel, body, audience, scheduled_for, status, created_by) VALUES
  ('c5100000-0000-0000-0000-000000000004', 'c5cccccc-0000-0000-0000-000000000000', 'sms', 'Old', '{all}', now() + interval '1 day', 'scheduled', 'c5000000-0000-0000-0000-000000000001');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE scheduled_messages SET status = 'cancelled' WHERE id = 'c5100000-0000-0000-0000-000000000004'$$,
  'an officer can cancel an older text to the whole chapter');
RESET ROLE;
SELECT is((SELECT count(*) FROM audit_logs WHERE action = 'emergency_text' AND resource_id = 'c5100000-0000-0000-0000-000000000003'), 1::bigint,
  'an emergency text is written to the activity log');
SELECT is((SELECT count(*) FROM audit_logs WHERE action = 'text_approved' AND resource_id = 'c5100000-0000-0000-0000-000000000001'), 2::bigint,
  'each approval is written to the activity log');

-- ---------------------------------------------------------------- 3. deliveries: once per person, officers read
INSERT INTO message_deliveries (org_id, dedupe_key, scheduled_message_id, user_id, recipient_name, channel, address, status) VALUES
  ('c5cccccc-0000-0000-0000-000000000000', 'scheduled:c5100000-0000-0000-0000-000000000002', 'c5100000-0000-0000-0000-000000000002', 'c5000000-0000-0000-0000-000000000004', 'Real Member', 'sms', '+15555550104', 'queued'),
  ('c5cccccc-0000-0000-0000-000000000000', 'scheduled:c5100000-0000-0000-0000-000000000002', 'c5100000-0000-0000-0000-000000000002', 'c5000000-0000-0000-0000-000000000005', 'Member Two', 'sms', '+15555550105', 'queued');
SELECT throws_ok($$INSERT INTO message_deliveries (org_id, dedupe_key, user_id, channel, address) VALUES ('c5cccccc-0000-0000-0000-000000000000', 'scheduled:c5100000-0000-0000-0000-000000000002', 'c5000000-0000-0000-0000-000000000004', 'sms', '+15555550104')$$,
  '23505', NULL, 'the same message cannot be recorded twice for one person on one channel');
SELECT lives_ok($$INSERT INTO message_deliveries (org_id, dedupe_key, user_id, channel) VALUES ('c5cccccc-0000-0000-0000-000000000000', 'scheduled:c5100000-0000-0000-0000-000000000002', 'c5000000-0000-0000-0000-000000000004', 'in_app')$$,
  'the same person can get it on another channel');

-- Two sending runs at once get different people.
SELECT is((SELECT count(*) FROM claim_message_deliveries('c5100000-0000-0000-0000-000000000002', 1)), 1::bigint, 'the first run takes one person');
SELECT is((SELECT count(*) FROM claim_message_deliveries('c5100000-0000-0000-0000-000000000002', 5)), 1::bigint, 'the second run gets only the one left');
SELECT is((SELECT count(*) FROM claim_message_deliveries('c5100000-0000-0000-0000-000000000002', 5)), 0::bigint, 'nobody is taken twice');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(id) FROM message_deliveries), 0::bigint, 'a member cannot read delivery records');
SELECT throws_ok($$INSERT INTO message_deliveries (org_id, dedupe_key, user_id, channel) VALUES ('c5cccccc-0000-0000-0000-000000000000', 'x', 'c5000000-0000-0000-0000-000000000004', 'sms')$$,
  '42501', NULL, 'or write them');
SELECT throws_ok($$SELECT * FROM claim_message_deliveries('c5100000-0000-0000-0000-000000000002', 5)$$, '42501', NULL, 'or run the sending job''s claim');
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(id) FROM message_deliveries), 0::bigint, 'an officer who does not send texts cannot read delivery records');
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(id) FROM message_deliveries), 3::bigint, 'an officer who sends texts sees what happened');
SELECT throws_ok($$SELECT address FROM message_deliveries$$, '42501', NULL, 'but not the phone numbers or email addresses');
SELECT throws_ok($$UPDATE message_deliveries SET status = 'delivered'$$, '42501', NULL, 'but cannot change a delivery record');
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000009","role":"authenticated"}', true);
SELECT is((SELECT count(id) FROM message_deliveries), 0::bigint, 'another chapter sees none');
RESET ROLE;

-- ---------------------------------------------------------------- 4. chat: hide, not edit; clear hides and logs
INSERT INTO chat_rooms (id, org_id, name, room_type, created_by) VALUES
  ('c5600000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'General', 'group', 'c5000000-0000-0000-0000-000000000001'),
  ('c5600000-0000-0000-0000-000000000002', 'c5cccccc-0000-0000-0000-000000000000', 'Exec', 'group', 'c5000000-0000-0000-0000-000000000001');
INSERT INTO chat_room_members (room_id, org_id, user_id, last_read_at) VALUES
  ('c5600000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000001', NULL),
  ('c5600000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000003', NULL),
  ('c5600000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000004', NULL),
  ('c5600000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000005', NULL),
  ('c5600000-0000-0000-0000-000000000002', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000001', NULL);
INSERT INTO chat_messages (id, room_id, org_id, sender_id, sender_name, body, created_at) VALUES
  ('c5700000-0000-0000-0000-000000000001', 'c5600000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000004', 'Real Member', 'original words', now() - interval '3 minutes'),
  ('c5700000-0000-0000-0000-000000000002', 'c5600000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000005', 'Member Two', 'second', now() - interval '2 minutes'),
  ('c5700000-0000-0000-0000-000000000003', 'c5600000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000001', 'Owner', 'third', now() - interval '1 minute'),
  ('c5700000-0000-0000-0000-000000000004', 'c5600000-0000-0000-0000-000000000002', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000001', 'Owner', 'exec only', now());

-- An officer (vice president) moderates.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT throws_ok($$UPDATE chat_messages SET body = 'officer rewrote this' WHERE id = 'c5700000-0000-0000-0000-000000000001'$$,
  '42501', NULL, 'an officer cannot rewrite someone else''s message');
UPDATE chat_messages SET sender_name = 'Someone Else' WHERE id = 'c5700000-0000-0000-0000-000000000001';
DELETE FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001';
SELECT is((SELECT count(*) FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001'), 1::bigint, 'an officer''s delete of someone else''s message removes nothing');
SELECT lives_ok($$UPDATE chat_messages SET hidden_at = now() WHERE id = 'c5700000-0000-0000-0000-000000000001'$$, 'an officer can hide it');
RESET ROLE;
SELECT is((SELECT body FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001'), 'original words', 'the words are kept');
SELECT is((SELECT sender_name FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001'), 'Real Member', 'the sender cannot be changed');
SELECT is((SELECT hidden_by FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001'), 'c5000000-0000-0000-0000-000000000003'::uuid, 'who hid it is recorded');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001'), 0::bigint, 'other members no longer see a hidden message');
SELECT throws_ok($$UPDATE chat_messages SET hidden_at = now() WHERE id = 'c5700000-0000-0000-0000-000000000002'$$,
  '42501', NULL, 'a member cannot hide messages');
SELECT throws_ok($$SELECT hide_chat_room_messages('c5600000-0000-0000-0000-000000000001')$$, '42501', NULL, 'a member cannot clear a chat');
-- Unread counts and last message for every room at once.
SELECT is((SELECT count(*) FROM chat_room_summaries('c5cccccc-0000-0000-0000-000000000000')), 1::bigint, 'the chat list covers only rooms the member is in');
SELECT is((SELECT unread_count FROM chat_room_summaries('c5cccccc-0000-0000-0000-000000000000')), 1, 'unread skips their own and hidden messages');
SELECT is((SELECT last_body FROM chat_room_summaries('c5cccccc-0000-0000-0000-000000000000')), 'third', 'and shows the newest visible message');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001'), 1::bigint, 'the sender still sees their hidden message');
SELECT throws_ok($$UPDATE chat_messages SET body = 'changed' WHERE id = 'c5700000-0000-0000-0000-000000000001'$$, '42501', NULL, 'a hidden message cannot be changed');
SELECT throws_ok($$UPDATE chat_messages SET hidden_at = NULL WHERE id = 'c5700000-0000-0000-0000-000000000001'$$, '42501', NULL, 'and the sender cannot show it again');
DELETE FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT is((SELECT count(*) FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001'), 1::bigint, 'or delete it to remove what an officer hid');

-- The sender edits their own visible message; it is marked.
SELECT set_config('request.jwt.claims', '', true);
UPDATE chat_messages SET hidden_at = NULL, hidden_by = NULL WHERE id = 'c5700000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE chat_messages SET body = 'fixed typo' WHERE id = 'c5700000-0000-0000-0000-000000000001'$$, 'the sender can edit');
SELECT isnt((SELECT edited_at FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000001'), NULL, 'and the edit is marked');
DELETE FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000002';
RESET ROLE;
SELECT is((SELECT count(*) FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000002'), 1::bigint, 'a member cannot delete someone else''s message');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
DELETE FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000002';
RESET ROLE;
SELECT is((SELECT count(*) FROM chat_messages WHERE id = 'c5700000-0000-0000-0000-000000000002'), 1::bigint, 'an officer cannot delete someone else''s message either (they hide it)');
SET LOCAL ROLE authenticated;
SELECT is(hide_chat_room_messages('c5600000-0000-0000-0000-000000000001'), 3, 'clearing a chat hides every visible message');
RESET ROLE;
SELECT is((SELECT count(*) FROM chat_messages WHERE room_id = 'c5600000-0000-0000-0000-000000000001'), 3::bigint, 'nothing was deleted');
SELECT is((SELECT count(*) FROM audit_logs WHERE action = 'chat_cleared' AND resource_id = 'c5600000-0000-0000-0000-000000000001'), 1::bigint, 'clearing is logged with who did it');
SELECT is((SELECT actor_id FROM audit_logs WHERE action = 'chat_cleared' AND resource_id = 'c5600000-0000-0000-0000-000000000001'), 'c5000000-0000-0000-0000-000000000003'::uuid, 'by the officer who cleared it');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT throws_ok($$SELECT hide_chat_room_messages('c5600000-0000-0000-0000-000000000001')$$, '42501', NULL, 'an officer who is not in a chat cannot clear it');
RESET ROLE;

-- ---------------------------------------------------------------- 5. interchapter messages: sender is the signed-in person
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c5000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
INSERT INTO messages (id, org_id, sender_id, sender_name, body, audience) VALUES
  ('c5800000-0000-0000-0000-000000000001', 'c5cccccc-0000-0000-0000-000000000000', 'c5000000-0000-0000-0000-000000000001', 'The President', 'pretending', 'interchapter');
SELECT is((SELECT sender_id FROM messages WHERE id = 'c5800000-0000-0000-0000-000000000001'), 'c5000000-0000-0000-0000-000000000004'::uuid,
  'a member cannot post as someone else: the sender is always the signed-in person');
SELECT is((SELECT sender_name FROM messages WHERE id = 'c5800000-0000-0000-0000-000000000001'), 'Real Member',
  'and the name comes from their profile, not the browser');
SELECT throws_ok($$INSERT INTO messages (org_id, body, audience) VALUES ('c5dddddd-0000-0000-0000-000000000000', 'x', 'interchapter')$$,
  '42501', NULL, 'and cannot post in another chapter');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
