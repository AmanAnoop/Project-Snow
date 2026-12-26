-- Agent 05: messages and chats use the shared permission system (migration 124).
-- A seat that grants a permission counts exactly like a role that does.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- Owner (…01), general member holding a "Comms Lead" seat with send_mass_texts (…02),
-- treasurer (…03, an officer without chat moderation or texting), member (…04).
INSERT INTO auth.users (id, email) VALUES
  ('c6000000-0000-0000-0000-000000000001', 'owner-c6@test.local'),
  ('c6000000-0000-0000-0000-000000000002', 'seat-c6@test.local'),
  ('c6000000-0000-0000-0000-000000000003', 'treasurer-c6@test.local'),
  ('c6000000-0000-0000-0000-000000000004', 'member-c6@test.local');
INSERT INTO organizations (id, name, type, invite_code) VALUES
  ('c6cccccc-0000-0000-0000-000000000000', 'Chapter C6', 'fraternity', 'CHAPC600');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('c6cccccc-0000-0000-0000-000000000000', 'c6000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('c6cccccc-0000-0000-0000-000000000000', 'c6000000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('c6cccccc-0000-0000-0000-000000000000', 'c6000000-0000-0000-0000-000000000003', 'treasurer', 'active'),
  ('c6cccccc-0000-0000-0000-000000000000', 'c6000000-0000-0000-0000-000000000004', 'general_member', 'active');
INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('c6400000-0000-0000-0000-000000000001', 'c6cccccc-0000-0000-0000-000000000000', 'comms_lead', 'Comms Lead');
INSERT INTO position_permissions (position_id, permission) VALUES
  ('c6400000-0000-0000-0000-000000000001', 'send_mass_texts');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('c6cccccc-0000-0000-0000-000000000000', 'c6400000-0000-0000-0000-000000000001', 'c6000000-0000-0000-0000-000000000002');

-- The owner writes a text to the whole chapter; the seat holder approves it.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c6000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
INSERT INTO scheduled_messages (id, org_id, channel, body, audience, scheduled_for) VALUES
  ('c6100000-0000-0000-0000-000000000001', 'c6cccccc-0000-0000-0000-000000000000', 'sms', 'Meeting moved', '{active}', now());
SELECT set_config('request.jwt.claims', '{"sub":"c6000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is(review_scheduled_message('c6100000-0000-0000-0000-000000000001', true, 'Meeting moved', '{active}'), 'scheduled',
  'a member whose seat grants texting can approve as the second officer');
SELECT set_config('request.jwt.claims', '{"sub":"c6000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM scheduled_messages), 0::bigint, 'a treasurer (no texting or announcement permission) does not see scheduled messages');
SELECT throws_ok($$INSERT INTO scheduled_messages (org_id, channel, body, audience, scheduled_for) VALUES ('c6cccccc-0000-0000-0000-000000000000', 'announcement', 'x', '{all}', now())$$,
  '42501', NULL, 'or schedule announcements');
SELECT set_config('request.jwt.claims', '{"sub":"c6000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is(review_scheduled_message('c6100000-0000-0000-0000-000000000001', true, 'Meeting moved', '{active}'), NULL, 'a plain member still cannot approve');
RESET ROLE;

-- The seat ends: the power goes with it.
SELECT set_config('request.jwt.claims', '', true);
UPDATE org_position_holders SET ends_on = current_date - 1, starts_on = current_date - 30
  WHERE user_id = 'c6000000-0000-0000-0000-000000000002';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c6000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is(can_send_org_messages('c6cccccc-0000-0000-0000-000000000000'), false, 'after the seat ends, texting access ends');
RESET ROLE;

-- Chat moderation follows permissions too.
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO chat_rooms (id, org_id, name, room_type, created_by) VALUES
  ('c6600000-0000-0000-0000-000000000001', 'c6cccccc-0000-0000-0000-000000000000', 'General', 'group', 'c6000000-0000-0000-0000-000000000001');
INSERT INTO chat_room_members (room_id, org_id, user_id) VALUES
  ('c6600000-0000-0000-0000-000000000001', 'c6cccccc-0000-0000-0000-000000000000', 'c6000000-0000-0000-0000-000000000001'),
  ('c6600000-0000-0000-0000-000000000001', 'c6cccccc-0000-0000-0000-000000000000', 'c6000000-0000-0000-0000-000000000003'),
  ('c6600000-0000-0000-0000-000000000001', 'c6cccccc-0000-0000-0000-000000000000', 'c6000000-0000-0000-0000-000000000004');
INSERT INTO chat_messages (id, room_id, org_id, sender_id, sender_name, body) VALUES
  ('c6700000-0000-0000-0000-000000000001', 'c6600000-0000-0000-0000-000000000001', 'c6cccccc-0000-0000-0000-000000000000', 'c6000000-0000-0000-0000-000000000004', 'Member', 'hello');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c6000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
UPDATE chat_messages SET hidden_at = now() WHERE id = 'c6700000-0000-0000-0000-000000000001';
SELECT is((SELECT hidden_at FROM chat_messages WHERE id = 'c6700000-0000-0000-0000-000000000001'), NULL,
  'a treasurer cannot hide chat messages (no moderation permission)');
SELECT throws_ok($$SELECT hide_chat_room_messages('c6600000-0000-0000-0000-000000000001')$$, '42501', NULL, 'or clear a chat');
SELECT set_config('request.jwt.claims', '{"sub":"c6000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE chat_messages SET hidden_at = now() WHERE id = 'c6700000-0000-0000-0000-000000000001'$$, 'the owner can hide');
SELECT set_config('request.jwt.claims', '{"sub":"c6000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM chat_messages WHERE id = 'c6700000-0000-0000-0000-000000000001'), 0::bigint,
  'and a treasurer no longer sees the hidden message');
SELECT throws_ok($$SELECT * FROM org_permission_holders('c6cccccc-0000-0000-0000-000000000000', 'send_mass_texts')$$,
  '42501', NULL, 'nobody signed in can list who holds a permission');
RESET ROLE;

SELECT set_config('request.jwt.claims', '', true);
SELECT is((SELECT array_agg(u ORDER BY u) FROM org_permission_holders('c6cccccc-0000-0000-0000-000000000000', 'send_mass_texts') u),
  ARRAY['c6000000-0000-0000-0000-000000000001']::uuid[], 'the server lists the people who hold a permission now');

SELECT * FROM finish();
ROLLBACK;
