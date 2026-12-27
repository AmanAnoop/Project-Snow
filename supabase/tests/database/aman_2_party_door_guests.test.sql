-- Party door tables (migration 358, #233): guest settings, guest statuses and
-- the door log. Each read and write as the social chair (guest lists), the
-- secretary (scanner only), a plain member, a suspended officer, another
-- chapter's owner and someone signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('a2820000-0000-0000-0000-000000000001', 'social-282@test.local'),
  ('a2820000-0000-0000-0000-000000000002', 'sec-282@test.local'),
  ('a2820000-0000-0000-0000-000000000003', 'alex-282@test.local'),
  ('a2820000-0000-0000-0000-000000000004', 'blake-282@test.local'),
  ('a2820000-0000-0000-0000-000000000005', 'suspended-282@test.local'),
  ('a2820000-0000-0000-0000-000000000006', 'other-282@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a282aaaa-0000-0000-0000-000000000000', 'Door chapter', 'fraternity', 'A2DOOR01', 'a2-door-one'),
  ('a282bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A2DOOR02', 'a2-door-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a282aaaa-0000-0000-0000-000000000000', 'a2820000-0000-0000-0000-000000000001', 'social_chair', 'active'),
  ('a282aaaa-0000-0000-0000-000000000000', 'a2820000-0000-0000-0000-000000000002', 'secretary', 'active'),
  ('a282aaaa-0000-0000-0000-000000000000', 'a2820000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a282aaaa-0000-0000-0000-000000000000', 'a2820000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('a282aaaa-0000-0000-0000-000000000000', 'a2820000-0000-0000-0000-000000000005', 'social_chair', 'suspended'),
  ('a282bbbb-0000-0000-0000-000000000000', 'a2820000-0000-0000-0000-000000000006', 'owner', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2821000-0000-0000-0000-000000000003', 'a282aaaa-0000-0000-0000-000000000000', 'a2820000-0000-0000-0000-000000000003', 'Alex Kim', 'alex-282@test.local'),
  ('a2821000-0000-0000-0000-000000000006', 'a282bbbb-0000-0000-0000-000000000000', 'a2820000-0000-0000-0000-000000000006', 'Other Owner', 'other-282@test.local');
INSERT INTO events (id, org_id, title, type, starts_at, ends_at, status) VALUES
  ('a2823000-0000-0000-0000-000000000001', 'a282aaaa-0000-0000-0000-000000000000', 'Mixer', 'brotherhood', now() + interval '2 hours', now() + interval '6 hours', 'upcoming'),
  ('a2823000-0000-0000-0000-000000000002', 'a282bbbb-0000-0000-0000-000000000000', 'Their party', 'brotherhood', now() + interval '2 hours', now() + interval '6 hours', 'upcoming'),
  ('a2823000-0000-0000-0000-000000000003', 'a282aaaa-0000-0000-0000-000000000000', 'No settings yet', 'brotherhood', now() + interval '1 day', now() + interval '1 day 4 hours', 'upcoming'),
  ('a2823000-0000-0000-0000-000000000004', 'a282aaaa-0000-0000-0000-000000000000', 'Last week', 'brotherhood', now() - interval '7 days', now() - interval '7 days' + interval '4 hours', 'past'),
  ('a2823000-0000-0000-0000-000000000005', 'a282aaaa-0000-0000-0000-000000000000', 'Officers only', 'brotherhood', now() + interval '2 days', now() + interval '2 days 4 hours', 'upcoming');
INSERT INTO event_guest_settings (event_id, org_id, who_may_bring) VALUES
  ('a2823000-0000-0000-0000-000000000005', 'a282aaaa-0000-0000-0000-000000000000', 'officers');

SET LOCAL ROLE authenticated;
CREATE OR REPLACE FUNCTION pg_temp.as_user(p uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
$$;

-- ── Settings: the social chair sets them, members read them ─────────
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000001');
SELECT lives_ok($$INSERT INTO event_guest_settings (event_id, org_id, guests_per_member, capacity, revision)
  VALUES ('a2823000-0000-0000-0000-000000000001', 'a282aaaa-0000-0000-0000-000000000000', 1, 150, 40)$$,
  'the social chair sets one guest each and room for 150');
SELECT is((SELECT revision FROM event_guest_settings WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 1, 'new settings start at revision 1, whatever was sent');
SELECT is((SELECT updated_by FROM event_guest_settings WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 'a2820000-0000-0000-0000-000000000001'::uuid, 'it records who changed them');
SELECT lives_ok($$UPDATE event_guest_settings SET host_inside_first = true, revision = 1 WHERE event_id = 'a2823000-0000-0000-0000-000000000001'$$, 'the social chair changes them');
SELECT is((SELECT revision FROM event_guest_settings WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 2, 'each change moves the revision on');
SELECT throws_ok($$INSERT INTO event_guest_settings (event_id, org_id) VALUES ('a2823000-0000-0000-0000-000000000003', 'a282bbbb-0000-0000-0000-000000000000')$$,
  '23514', 'That event is not in this chapter.', 'settings cannot be filed under another chapter');
SELECT throws_ok($$INSERT INTO event_guest_settings (event_id, org_id) VALUES ('a2823000-0000-0000-0000-000000000002', 'a282bbbb-0000-0000-0000-000000000000')$$,
  '42501', NULL, 'the social chair cannot set another chapter''s event');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000003');
SELECT is((SELECT guests_per_member FROM event_guest_settings WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 1, 'a member sees how many guests they may bring');
UPDATE event_guest_settings SET guests_per_member = 9 WHERE event_id = 'a2823000-0000-0000-0000-000000000001';
SELECT is((SELECT guests_per_member FROM event_guest_settings WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 1, 'a member cannot change the settings');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000002');
UPDATE event_guest_settings SET capacity = 999 WHERE event_id = 'a2823000-0000-0000-0000-000000000001';
SELECT is((SELECT capacity FROM event_guest_settings WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 150, 'the scanner alone cannot change the settings');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000005');
UPDATE event_guest_settings SET capacity = 1 WHERE event_id = 'a2823000-0000-0000-0000-000000000001';
SELECT is((SELECT count(*) FROM event_guest_settings), 0::bigint, 'a suspended social chair does not see the settings');
RESET ROLE;
SELECT is((SELECT capacity FROM event_guest_settings WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 150, 'or change them');
SET LOCAL ROLE authenticated;

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000006');
SELECT is((SELECT count(*) FROM event_guest_settings WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 0::bigint, 'another chapter cannot read them');

-- ── Guests: a member brings their own, within the settings ──────────
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000003');
SELECT lives_ok($$INSERT INTO event_guests (id, event_id, guest_name, status, pass_token_hash, host_user_id, arrived_at)
  VALUES ('a2824000-0000-0000-0000-000000000001', 'a2823000-0000-0000-0000-000000000001', 'Sam Guest', 'inside', 'forged', 'a2820000-0000-0000-0000-000000000004', now())$$,
  'a member adds a guest');
SELECT is((SELECT status FROM event_guests WHERE id = 'a2824000-0000-0000-0000-000000000001'), 'invited', 'a member''s guest starts invited, whatever was sent');
SELECT is((SELECT host_user_id FROM event_guests WHERE id = 'a2824000-0000-0000-0000-000000000001'), 'a2820000-0000-0000-0000-000000000003'::uuid, 'and is the member''s own guest');
RESET ROLE;
SELECT ok((SELECT pass_token_hash IS NULL AND arrived_at IS NULL FROM event_guests WHERE id = 'a2824000-0000-0000-0000-000000000001'), 'a member cannot set a pass or door times');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000001', 'Second Guest')$$,
  '42501', 'You can bring 1 guest(s) to this event.', 'a member cannot pass the guest limit');
UPDATE event_guests SET status = 'inside' WHERE id = 'a2824000-0000-0000-0000-000000000001';
SELECT is((SELECT status FROM event_guests WHERE id = 'a2824000-0000-0000-0000-000000000001'), 'invited', 'a member cannot let their guest in');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000001');
UPDATE event_guest_settings SET who_may_bring = 'officers' WHERE event_id = 'a2823000-0000-0000-0000-000000000001';
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000004');
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000001', 'Blake Guest')$$,
  '42501', 'Only officers can bring guests to this event.', 'a member cannot bring guests when only officers may');
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000001');
UPDATE event_guest_settings SET who_may_bring = 'members', closes_at = now() - interval '1 minute' WHERE event_id = 'a2823000-0000-0000-0000-000000000001';
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000004');
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000001', 'Late Guest')$$,
  '42501', 'The guest list for this event has closed.', 'nobody adds a guest after the list closes');

SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000005', 'Blake Guest')$$,
  '42501', 'Only officers can bring guests to this event.', 'even on another event, officers-only holds');

-- With no settings row yet, the defaults hold: one guest each.
SELECT lives_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000003', 'First')$$, 'with no settings, a member brings one guest');
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000003', 'Second')$$,
  '42501', 'You can bring 1 guest(s) to this event.', 'with no settings, the limit is one');
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000004', 'Too late')$$,
  '42501', 'You can''t add guests to this event.', 'nobody adds a guest to an event that has ended');

-- A suspended member adds nobody.
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000005');
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000003', 'Sus Guest')$$,
  '42501', 'You can''t add guests to this event.', 'a suspended member cannot add a guest');

-- An officer may bring a guest when only officers may.
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000002');
SELECT lives_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000005', 'Officer Guest')$$, 'the secretary brings a guest to an officers-only event');
-- The scanner alone adds guests as a member: their own, within the limit.
SELECT lives_ok($$INSERT INTO event_guests (id, event_id, guest_name, host_user_id) VALUES ('a2824000-0000-0000-0000-000000000009', 'a2823000-0000-0000-0000-000000000003', 'Scan Guest', 'a2820000-0000-0000-0000-000000000004')$$, 'the secretary adds a guest');
SELECT is((SELECT host_user_id FROM event_guests WHERE id = 'a2824000-0000-0000-0000-000000000009'), 'a2820000-0000-0000-0000-000000000002'::uuid, 'a scanner without the guest list can only add their own guest');

-- Someone who manages the guest list can add a guest for a member, past the member's limit.
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000001');
SELECT lives_ok($$INSERT INTO event_guests (id, event_id, guest_name, host_user_id)
  VALUES ('a2824000-0000-0000-0000-000000000002', 'a2823000-0000-0000-0000-000000000001', 'Pat Plus', 'a2820000-0000-0000-0000-000000000003')$$,
  'the social chair adds a guest for Alex');
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name, host_user_id)
  VALUES ('a2823000-0000-0000-0000-000000000001', 'Nobody''s', 'a2820000-0000-0000-0000-000000000006')$$,
  '23514', 'The host must be in this chapter.', 'a guest''s host must be in the chapter');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000006');
SELECT is((SELECT count(*) FROM event_guests WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 0::bigint, 'another chapter cannot see the guests');
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name) VALUES ('a2823000-0000-0000-0000-000000000003', 'Crasher')$$,
  '42501', 'You can''t add guests to this event.', 'another chapter cannot add a guest, and learns nothing about the list');

-- ── Door log: door staff write as themselves, once per client_key ────
-- Since migration 364 only the door functions write the log. Give the table's own rule back here, to test what it holds to.
RESET ROLE;
GRANT INSERT ON event_door_log TO authenticated;
CREATE POLICY door_log_test_insert ON event_door_log FOR INSERT TO authenticated WITH CHECK (can_run_event_door(event_id) AND actor_id = auth.uid());
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000002');
SELECT lives_ok($$INSERT INTO event_door_log (id, org_id, event_id, guest_id, action, client_key, created_at)
  VALUES ('a2825000-0000-0000-0000-000000000001', 'a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'a2824000-0000-0000-0000-000000000001', 'entry', 'a2826000-0000-0000-0000-000000000001', '2020-01-01')$$,
  'the scanner logs an entry');
SELECT ok((SELECT created_at > now() - interval '1 minute' FROM event_door_log WHERE id = 'a2825000-0000-0000-0000-000000000001'), 'the log keeps the server''s time, not one that was sent');
SELECT is((SELECT actor_id FROM event_door_log WHERE id = 'a2825000-0000-0000-0000-000000000001'), 'a2820000-0000-0000-0000-000000000002'::uuid, 'the log says who did it');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, guest_id, action, client_key)
  VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'a2824000-0000-0000-0000-000000000001', 'entry', 'a2826000-0000-0000-0000-000000000001')$$,
  '23505', NULL, 'a retry with the same client_key is recorded once');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, action, undoes, guest_id, client_key)
  VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'undo', 'a2825000-0000-0000-0000-000000000001', 'a2824000-0000-0000-0000-000000000002', 'a2826000-0000-0000-0000-000000000009')$$,
  '23514', NULL, 'an undo names only what it undoes');
SELECT lives_ok($$INSERT INTO event_door_log (id, org_id, event_id, action, undoes, client_key)
  VALUES ('a2825000-0000-0000-0000-000000000002', 'a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'undo', 'a2825000-0000-0000-0000-000000000001', 'a2826000-0000-0000-0000-000000000002')$$,
  'an undo is a new row');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, action, undoes, client_key)
  VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'undo', 'a2825000-0000-0000-0000-000000000001', 'a2826000-0000-0000-0000-000000000010')$$,
  '23505', NULL, 'a door action is undone once');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, action, undoes, client_key)
  VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'undo', 'a2825000-0000-0000-0000-000000000002', 'a2826000-0000-0000-0000-000000000011')$$,
  '23514', 'Only a door action on this event can be undone.', 'an undo cannot be undone');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, action, client_key)
  VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'undo', 'a2826000-0000-0000-0000-000000000003')$$,
  '23514', NULL, 'an undo says what it undoes');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, action, member_id, client_key)
  VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'entry', 'a2821000-0000-0000-0000-000000000006', 'a2826000-0000-0000-0000-000000000004')$$,
  '23514', 'That member is not in this chapter.', 'the log cannot name another chapter''s member');
SELECT lives_ok($$INSERT INTO event_door_log (id, org_id, event_id, guest_id, action, actor_id, client_key)
  VALUES ('a2825000-0000-0000-0000-000000000005', 'a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'a2824000-0000-0000-0000-000000000001', 'exit', 'a2820000-0000-0000-0000-000000000001', 'a2826000-0000-0000-0000-000000000005')$$,
  'an exit is logged');
SELECT is((SELECT actor_id FROM event_door_log WHERE id = 'a2825000-0000-0000-0000-000000000005'), 'a2820000-0000-0000-0000-000000000002'::uuid, 'nobody logs a door action as someone else: the signed-in person is kept');
SELECT throws_ok($$UPDATE event_door_log SET action = 'refusal' WHERE id = 'a2825000-0000-0000-0000-000000000001'$$, '42501', NULL, 'the log cannot be changed');
SELECT throws_ok($$DELETE FROM event_door_log WHERE id = 'a2825000-0000-0000-0000-000000000001'$$, '42501', NULL, 'the log cannot be deleted');
SELECT throws_ok($$TRUNCATE event_door_log$$, '42501', NULL, 'the log cannot be emptied');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000003');
SELECT is((SELECT count(*) FROM event_door_log), 0::bigint, 'a plain member cannot read the door log');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, guest_id, action, client_key)
  VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'a2824000-0000-0000-0000-000000000001', 'entry', 'a2826000-0000-0000-0000-000000000006')$$,
  '42501', NULL, 'a plain member cannot write the door log');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000005');
SELECT is((SELECT count(*) FROM event_door_log), 0::bigint, 'a suspended officer cannot read the door log');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, guest_id, action, client_key)
  VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'a2824000-0000-0000-0000-000000000001', 'entry', 'a2826000-0000-0000-0000-000000000007')$$,
  '42501', NULL, 'a suspended officer cannot write the door log');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000006');
SELECT is((SELECT count(*) FROM event_door_log), 0::bigint, 'another chapter cannot read the door log');

SELECT pg_temp.as_user('a2820000-0000-0000-0000-000000000001');
SELECT is((SELECT count(*) FROM event_door_log WHERE event_id = 'a2823000-0000-0000-0000-000000000001'), 3::bigint, 'the social chair reads the whole log');
RESET ROLE;
SELECT throws_ok($$DELETE FROM event_guests WHERE id = 'a2824000-0000-0000-0000-000000000001'$$, '23503', NULL, 'a guest with door history cannot be deleted from under the log');
-- A member with door history can still be deleted. The log keeps the row, without them.
INSERT INTO event_door_log (id, org_id, event_id, member_id, action, client_key) VALUES ('a2825000-0000-0000-0000-000000000006', 'a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'a2821000-0000-0000-0000-000000000003', 'entry', 'a2826000-0000-0000-0000-000000000012');
SELECT throws_ok($$INSERT INTO event_door_log (org_id, event_id, action, client_key) VALUES ('a282aaaa-0000-0000-0000-000000000000', 'a2823000-0000-0000-0000-000000000001', 'entry', 'a2826000-0000-0000-0000-000000000013')$$, '23514', 'A door action is about one person.', 'an entry says who it is about');
SELECT lives_ok($$DELETE FROM member_profiles WHERE id = 'a2821000-0000-0000-0000-000000000003'$$, 'a member with door history can be deleted');
SELECT is((SELECT action || ' ' || (member_id IS NULL) FROM event_door_log WHERE id = 'a2825000-0000-0000-0000-000000000006'), 'entry true', 'and the log still counts the entry');
SET LOCAL ROLE authenticated;

-- ── Signed out ────────────────────────────────────────────────────────
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT count(*) FROM event_guest_settings$$, '42501', NULL, 'someone signed out cannot read the settings');
SELECT throws_ok($$SELECT count(*) FROM event_door_log$$, '42501', NULL, 'someone signed out cannot read the door log');
SELECT throws_ok($$INSERT INTO event_guests (event_id, guest_name, status) VALUES ('a2823000-0000-0000-0000-000000000003', 'Anon', 'inside')$$, '42501', NULL, 'someone signed out cannot add a guest');

SELECT * FROM finish();
ROLLBACK;
