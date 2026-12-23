-- Agent 08: door check-in (150), one vote per person (151), capacity and
-- waitlist (152), trip write rules (153), and risky events staying hidden
-- until approved (083, re-checked here).
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- Chapter: owner (…01), social chair (…02), members (…11, …12, …13).
-- Another chapter's owner (…91).
INSERT INTO auth.users (id, email) VALUES
  ('08000000-0000-0000-0000-000000000001', 'owner-08@test.local'),
  ('08000000-0000-0000-0000-000000000002', 'social-08@test.local'),
  ('08000000-0000-0000-0000-000000000011', 'm1-08@test.local'),
  ('08000000-0000-0000-0000-000000000012', 'm2-08@test.local'),
  ('08000000-0000-0000-0000-000000000013', 'm3-08@test.local'),
  ('08000000-0000-0000-0000-000000000091', 'other-08@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('08aaaaaa-0000-0000-0000-000000000000', 'Eight', 'fraternity', 'EIGHT081', 'eightslug'),
  ('08bbbbbb-0000-0000-0000-000000000000', 'Other', 'fraternity', 'OTHER081', 'otherslug');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000002', 'social_chair', 'active'),
  ('08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000011', 'general_member', 'active'),
  ('08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000012', 'general_member', 'active'),
  ('08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000013', 'general_member', 'active'),
  ('08bbbbbb-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000091', 'owner', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('08200000-0000-0000-0000-000000000011', '08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000011', 'Jake One', 'm1-08@test.local'),
  ('08200000-0000-0000-0000-000000000012', '08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000012', 'Jake Two', 'm2-08@test.local'),
  ('08200000-0000-0000-0000-000000000013', '08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000013', 'Sam Three', 'm3-08@test.local');
INSERT INTO pnm_leads (id, org_id, full_name) VALUES
  ('08900000-0000-0000-0000-000000000001', '08aaaaaa-0000-0000-0000-000000000000', 'Pat Rushee');
-- Events: an open chapter meeting, and a mixer with two spots and a waitlist.
INSERT INTO events (id, org_id, title, type, starts_at, status, created_by, rsvp_limit, waitlist_enabled) VALUES
  ('08300000-0000-0000-0000-000000000001', '08aaaaaa-0000-0000-0000-000000000000', 'Chapter', 'chapter_meeting', now() + interval '1 day', 'upcoming', '08000000-0000-0000-0000-000000000001', NULL, false),
  ('08300000-0000-0000-0000-000000000002', '08aaaaaa-0000-0000-0000-000000000000', 'Mixer', 'mixer', now() + interval '3 days', 'upcoming', '08000000-0000-0000-0000-000000000001', 2, true),
  ('08300000-0000-0000-0000-000000000003', '08aaaaaa-0000-0000-0000-000000000000', 'Dinner', 'brotherhood', now() + interval '4 days', 'upcoming', '08000000-0000-0000-0000-000000000001', 1, false);
INSERT INTO event_pnm_invites (id, event_id, org_id, pnm_id) VALUES
  ('08910000-0000-0000-0000-000000000001', '08300000-0000-0000-0000-000000000001', '08aaaaaa-0000-0000-0000-000000000000', '08900000-0000-0000-0000-000000000001');
-- A poll with three votes counted the old way (migration 151 copies these into legacy_votes).
INSERT INTO event_polls (id, event_id, question, options, votes, legacy_votes) VALUES
  ('08400000-0000-0000-0000-000000000001', '08300000-0000-0000-0000-000000000001', 'When?', '["7 PM", "8 PM"]', '{"0": 3}', '{"0": 3}');
INSERT INTO greek_travel_trips (id, org_id, name, start_date, end_date) VALUES
  ('08500000-0000-0000-0000-000000000001', '08aaaaaa-0000-0000-0000-000000000000', 'Formal', current_date + 30, current_date + 32);
INSERT INTO greek_trip_templates (id, org_id, name, type) VALUES
  ('08510000-0000-0000-0000-000000000001', '08aaaaaa-0000-0000-0000-000000000000', 'Formal template', 'formal');

SET LOCAL ROLE authenticated;

-- ═══ Door check-in ═══════════════════════════════════════════
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'member', '08200000-0000-0000-0000-000000000012')$$,
  '42501', NULL, 'a member cannot check someone else in');
SELECT throws_ok($$SELECT public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'member', '08200000-0000-0000-0000-000000000011')$$,
  '42501', NULL, 'a member cannot check themselves in');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000091","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'member', '08200000-0000-0000-0000-000000000011')$$,
  'P0002', NULL, 'another chapter''s owner cannot even find the event');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is(public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'member', '08200000-0000-0000-0000-000000000011', 'manual') ->> 'result',
  'checked_in', 'an officer checks in a member who never RSVP''d');
SELECT is(public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'member', '08200000-0000-0000-0000-000000000011', 'qr') ->> 'result',
  'already', 'a second scan is told the member is already in');
SELECT isnt(public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'member', '08200000-0000-0000-0000-000000000011') ->> 'checked_in_at',
  NULL, 'the second scan learns the time of the first');
SELECT is((SELECT count(*) FROM event_rsvps WHERE event_id = '08300000-0000-0000-0000-000000000001' AND member_id = '08200000-0000-0000-0000-000000000011'),
  1::bigint, 'only one RSVP row exists for the member');
SELECT is((SELECT check_in_method FROM event_rsvps WHERE event_id = '08300000-0000-0000-0000-000000000001' AND member_id = '08200000-0000-0000-0000-000000000011'),
  'manual', 'the first check-in''s method is kept');
SELECT throws_ok($$SELECT public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'member', '08200000-0000-0000-0000-000000000099')$$,
  'P0002', NULL, 'an unknown member is refused');

SELECT is(public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'pnm', '08910000-0000-0000-0000-000000000001') ->> 'result',
  'checked_in', 'an officer checks in an invited recruit');
SELECT is((SELECT rsvp_status FROM event_pnm_invites WHERE id = '08910000-0000-0000-0000-000000000001'),
  'going', 'a pending recruit becomes going when checked in');
SELECT is(public.event_door_check_in('08300000-0000-0000-0000-000000000001', 'pnm', '08910000-0000-0000-0000-000000000001') ->> 'result',
  'already', 'a recruit cannot be checked in twice');

-- Undo reports what happened.
SELECT is(public.event_door_undo_check_in('08300000-0000-0000-0000-000000000001', 'pnm', '08910000-0000-0000-0000-000000000001') ->> 'result',
  'undone', 'undo clears a recruit''s check-in');
SELECT is(public.event_door_undo_check_in('08300000-0000-0000-0000-000000000001', 'pnm', '08910000-0000-0000-0000-000000000001') ->> 'result',
  'not_checked_in', 'a second undo says nothing changed');
SELECT throws_ok($$SELECT public.event_door_undo_check_in('08300000-0000-0000-0000-000000000001', 'rsvp', '08910000-0000-0000-0000-000000000001')$$,
  'P0002', NULL, 'undo of a row that is not on this event is refused');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_door_undo_check_in('08300000-0000-0000-0000-000000000001', 'rsvp', (SELECT id FROM event_rsvps WHERE member_id = '08200000-0000-0000-0000-000000000011' LIMIT 1))$$,
  '42501', NULL, 'a member cannot undo someone''s check-in');
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000001', 'going') ->> 'status', 'going', 'a member RSVPs going');
SELECT throws_ok($$UPDATE event_rsvps SET checked_in = true WHERE member_id = '08200000-0000-0000-0000-000000000012'$$,
  '42501', NULL, 'straight to the table: a member still cannot check themselves in');

-- ═══ Polls: one vote per person ══════════════════════════════
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is(public.event_poll_vote('08400000-0000-0000-0000-000000000001', 1) -> 'votes', '{"0": 3, "1": 1}'::jsonb,
  'a vote is counted on top of the counts from before');
SELECT is(public.event_poll_vote('08400000-0000-0000-0000-000000000001', 1) -> 'votes', '{"0": 3, "1": 1}'::jsonb,
  'voting again for the same option counts once');
SELECT is(public.event_poll_vote('08400000-0000-0000-0000-000000000001', 0) -> 'votes', '{"0": 4}'::jsonb,
  'changing a vote moves it');
SELECT throws_ok($$SELECT public.event_poll_vote('08400000-0000-0000-0000-000000000001', 2)$$,
  'P0001', NULL, 'a vote for an option that does not exist is refused');
UPDATE event_polls SET votes = '{"0": 99}' WHERE id = '08400000-0000-0000-0000-000000000001';
SELECT is((SELECT votes FROM event_polls WHERE id = '08400000-0000-0000-0000-000000000001'), '{"0": 4}'::jsonb,
  'straight to the table: a member cannot rewrite the counts');
SELECT throws_ok($$INSERT INTO event_poll_votes (poll_id, user_id, option_index) VALUES ('08400000-0000-0000-0000-000000000001', '08000000-0000-0000-0000-000000000012', 1)$$,
  '42501', NULL, 'straight to the table: a member cannot add a vote for someone else');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT is(public.event_poll_vote('08400000-0000-0000-0000-000000000001', 1) -> 'votes', '{"0": 4, "1": 1}'::jsonb,
  'a second person''s vote adds one');
SELECT is((SELECT count(*) FROM event_poll_votes), 1::bigint, 'people see only their own vote');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000091","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_poll_vote('08400000-0000-0000-0000-000000000001', 0)$$,
  'P0002', NULL, 'another chapter cannot vote');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$UPDATE event_polls SET votes = '{"0": 0}' WHERE id = '08400000-0000-0000-0000-000000000001'$$,
  '42501', NULL, 'even an officer cannot rewrite the counts');
SELECT lives_ok($$UPDATE event_polls SET question = 'What time?' WHERE id = '08400000-0000-0000-0000-000000000001'$$,
  'an officer can still edit the question');

-- ═══ Capacity and waitlist (Mixer: 2 spots, waitlist on) ═════
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000002', 'going') ->> 'status', 'going', 'first member gets a spot');
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000002', 'going') ->> 'status', 'going', 'tapping going again keeps the spot');
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000002', 'going') ->> 'status', 'going', 'second member takes the last spot');
SELECT throws_ok($$SELECT public.event_rsvp_set('08300000-0000-0000-0000-000000000002', 'waitlist')$$,
  'P0001', NULL, 'a member cannot pick a status the screen does not offer');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000013","role":"authenticated"}', true);
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000002', 'going'),
  '{"place": 1, "status": "waitlist", "member_id": "08200000-0000-0000-0000-000000000013", "waitlisted": true}'::jsonb,
  'the third member is put on the waitlist, first in line');
-- Straight to the table: the browser cannot skip the waitlist.
SELECT lives_ok($$UPDATE event_rsvps SET status = 'going' WHERE event_id = '08300000-0000-0000-0000-000000000002' AND member_id = '08200000-0000-0000-0000-000000000013'$$,
  'a direct update runs');
SELECT is((SELECT status FROM event_rsvps WHERE event_id = '08300000-0000-0000-0000-000000000002' AND member_id = '08200000-0000-0000-0000-000000000013'),
  'waitlist', 'but the member stays on the waitlist');
SELECT is((SELECT count(*) FROM event_rsvps WHERE event_id = '08300000-0000-0000-0000-000000000002' AND status = 'going'),
  2::bigint, 'the mixer still has two people going');

-- Someone cancels: the waitlist moves up and the person is told in the app.
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000002', 'not_going') ->> 'status', 'not_going', 'a member cancels');
SELECT is((SELECT status FROM event_rsvps WHERE event_id = '08300000-0000-0000-0000-000000000002' AND member_id = '08200000-0000-0000-0000-000000000013'),
  'going', 'the waiting member moves up');
RESET ROLE;
SELECT is((SELECT count(*) FROM notifications WHERE user_id = '08000000-0000-0000-0000-000000000013' AND type = 'event_waitlist_promoted'),
  1::bigint, 'the member who moved up gets one in-app alert');
SET LOCAL ROLE authenticated;

-- Nobody can move themselves up the line.
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000002', 'going') ->> 'status', 'waitlist', 'the member who cancelled is now waiting');
SELECT lives_ok($$UPDATE event_rsvps SET waitlisted_at = '2000-01-01' WHERE event_id = '08300000-0000-0000-0000-000000000002' AND member_id = '08200000-0000-0000-0000-000000000012'$$,
  'a direct update of the place in line runs');
SELECT isnt((SELECT waitlisted_at FROM event_rsvps WHERE event_id = '08300000-0000-0000-0000-000000000002' AND member_id = '08200000-0000-0000-0000-000000000012'),
  '2000-01-01'::timestamptz, 'but the place in line does not change');

-- An officer raises the limit: the waitlist moves up into the new spot.
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
UPDATE events SET rsvp_limit = 3 WHERE id = '08300000-0000-0000-0000-000000000002';
SELECT is((SELECT status FROM event_rsvps WHERE event_id = '08300000-0000-0000-0000-000000000002' AND member_id = '08200000-0000-0000-0000-000000000012'),
  'going', 'raising the limit moves the waiting member up');

-- Dinner: one spot, no waitlist.
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000003', 'going') ->> 'status', 'going', 'one member takes the only dinner spot');
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_rsvp_set('08300000-0000-0000-0000-000000000003', 'going')$$,
  'P0001', 'This event is full.', 'with no waitlist, a full event says so');
SELECT throws_ok($$INSERT INTO event_rsvps (event_id, member_id, user_id, status) VALUES ('08300000-0000-0000-0000-000000000003', '08200000-0000-0000-0000-000000000012', '08000000-0000-0000-0000-000000000012', 'going')$$,
  'P0001', 'This event is full.', 'straight to the table: a full event refuses too');
SELECT is(public.event_rsvp_set('08300000-0000-0000-0000-000000000003', 'maybe') ->> 'status', 'maybe', 'maybe is always allowed');

-- Officers at the door are not limited.
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is(public.event_door_check_in('08300000-0000-0000-0000-000000000003', 'member', '08200000-0000-0000-0000-000000000013') ->> 'result',
  'checked_in', 'an officer can check in someone at a full event');

-- ═══ Trips: members read, travel managers write ══════════════
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM greek_travel_trips), 1::bigint, 'a member can see the chapter''s trip');
SELECT is((SELECT count(*) FROM greek_trip_templates), 1::bigint, 'a member can see the chapter''s templates');
UPDATE greek_travel_trips SET name = 'Hijacked' WHERE id = '08500000-0000-0000-0000-000000000001';
DELETE FROM greek_travel_trips WHERE id = '08500000-0000-0000-0000-000000000001';
DELETE FROM greek_trip_templates WHERE id = '08510000-0000-0000-0000-000000000001';
SELECT throws_ok($$INSERT INTO greek_travel_trips (org_id, name, start_date, end_date) VALUES ('08aaaaaa-0000-0000-0000-000000000000', 'Mine', current_date, current_date)$$,
  '42501', NULL, 'a member cannot create a trip');
SELECT throws_ok($$INSERT INTO greek_trip_templates (org_id, name, type) VALUES ('08aaaaaa-0000-0000-0000-000000000000', 'Mine', 'formal')$$,
  '42501', NULL, 'a member cannot create a template');
SELECT throws_ok($$INSERT INTO greek_trip_itinerary_legs (trip_id, leg_type) VALUES ('08500000-0000-0000-0000-000000000001', 'transport')$$,
  '42501', NULL, 'a member cannot add to a trip''s itinerary');
SELECT throws_ok($$INSERT INTO greek_trip_documents (trip_id, filename, url) VALUES ('08500000-0000-0000-0000-000000000001', 'x.pdf', 'travel/x.pdf')$$,
  '42501', NULL, 'a member cannot add a trip document');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
UPDATE greek_travel_trips SET name = 'Social edit' WHERE id = '08500000-0000-0000-0000-000000000001';
SELECT throws_ok($$INSERT INTO greek_travel_trips (org_id, name, start_date, end_date) VALUES ('08aaaaaa-0000-0000-0000-000000000000', 'Social', current_date, current_date)$$,
  '42501', NULL, 'an officer who does not manage travel cannot create a trip');

RESET ROLE;
SELECT is((SELECT name FROM greek_travel_trips WHERE id = '08500000-0000-0000-0000-000000000001'), 'Formal',
  'the trip was not changed or deleted by a member or the social chair');
SELECT is((SELECT count(*) FROM greek_trip_templates WHERE id = '08510000-0000-0000-0000-000000000001'), 1::bigint,
  'the template was not deleted by a member');
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE greek_travel_trips SET name = 'Spring formal' WHERE id = '08500000-0000-0000-0000-000000000001'$$,
  'the owner can edit the trip');
SELECT is((SELECT name FROM greek_travel_trips WHERE id = '08500000-0000-0000-0000-000000000001'), 'Spring formal', 'the edit is saved');
SELECT lives_ok($$INSERT INTO greek_trip_documents (trip_id, filename, url) VALUES ('08500000-0000-0000-0000-000000000001', 'rooming.pdf', 'travel/08aaaaaa-0000-0000-0000-000000000000/08500000-0000-0000-0000-000000000001/rooming.pdf')$$,
  'the owner can add a trip document');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000091","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM greek_travel_trips WHERE org_id = '08aaaaaa-0000-0000-0000-000000000000'), 0::bigint,
  'another chapter cannot see the trip');

-- ═══ A risky event stays hidden until approved ═══════════════
SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO events (id, org_id, title, type, starts_at, status, alcohol, created_by)
  VALUES ('08300000-0000-0000-0000-000000000009', '08aaaaaa-0000-0000-0000-000000000000', 'Party', 'mixer', now() + interval '7 days', 'upcoming', true, '08000000-0000-0000-0000-000000000001')$$,
  'the owner creates an event with alcohol');
SELECT is((SELECT status FROM events WHERE id = '08300000-0000-0000-0000-000000000009'), 'draft', 'it is held as a draft');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM events WHERE id = '08300000-0000-0000-0000-000000000009'), 0::bigint, 'members cannot see it before approval');
SELECT throws_ok($$SELECT public.event_rsvp_set('08300000-0000-0000-0000-000000000009', 'going')$$,
  'P0002', NULL, 'members cannot RSVP to it before approval');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO risk_checklists (org_id, event_id, guest_ratio_checked, security_plan, emergency_plan, food_water_plan,
    alcohol_policy, transportation_plan, sober_monitors_assigned, metadata, approved)
  VALUES ('08aaaaaa-0000-0000-0000-000000000000', '08300000-0000-0000-0000-000000000009', true, true, true, true, true, true, true,
    '{"monitorIds": ["08200000-0000-0000-0000-000000000013"]}', true)$$,
  'the owner approves a complete risk checklist');
SELECT lives_ok($$UPDATE events SET risk_approved = true WHERE id = '08300000-0000-0000-0000-000000000009'$$,
  'and approves the event');
SELECT is((SELECT status FROM events WHERE id = '08300000-0000-0000-0000-000000000009'), 'upcoming', 'approval publishes it');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM events WHERE id = '08300000-0000-0000-0000-000000000009'), 1::bigint, 'members can see it once approved');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE events SET risk_approved = false WHERE id = '08300000-0000-0000-0000-000000000009'$$,
  'the owner withdraws approval');
SELECT is((SELECT status FROM events WHERE id = '08300000-0000-0000-0000-000000000009'), 'draft', 'withdrawing approval makes it a draft again');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM events WHERE id = '08300000-0000-0000-0000-000000000009'), 0::bigint, 'members cannot see it once approval is withdrawn');

-- ═══ Survey after the event (156) ════════════════════════════
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO events (id, org_id, title, type, starts_at, status, created_by) VALUES
  ('08300000-0000-0000-0000-000000000020', '08aaaaaa-0000-0000-0000-000000000000', 'Last week', 'brotherhood', now() - interval '2 days', 'past', '08000000-0000-0000-0000-000000000001'),
  ('08300000-0000-0000-0000-000000000021', '08aaaaaa-0000-0000-0000-000000000000', 'Next week', 'brotherhood', now() + interval '7 days', 'upcoming', '08000000-0000-0000-0000-000000000001');
INSERT INTO event_rsvps (event_id, member_id, user_id, status, checked_in) VALUES
  ('08300000-0000-0000-0000-000000000020', '08200000-0000-0000-0000-000000000011', '08000000-0000-0000-0000-000000000011', 'going', true),
  ('08300000-0000-0000-0000-000000000021', '08200000-0000-0000-0000-000000000011', '08000000-0000-0000-0000-000000000011', 'going', false);
SET LOCAL ROLE authenticated;

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO event_survey_responses (event_id, org_id, user_id, rating, comment)
  VALUES ('08300000-0000-0000-0000-000000000020', '08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000011', 4, 'Good food')$$,
  'someone who came can answer the survey');
SELECT throws_ok($$INSERT INTO event_survey_responses (event_id, org_id, user_id, rating)
  VALUES ('08300000-0000-0000-0000-000000000020', '08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000011', 5)$$,
  '23505', NULL, 'one answer per person (a second one replaces it through the route)');
SELECT throws_ok($$INSERT INTO event_survey_responses (event_id, org_id, user_id, rating)
  VALUES ('08300000-0000-0000-0000-000000000021', '08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000011', 5)$$,
  '42501', NULL, 'nobody can answer before the event starts');
SELECT throws_ok($$SELECT public.event_survey_summary('08300000-0000-0000-0000-000000000020')$$,
  'P0002', NULL, 'members cannot read the results');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT throws_ok($$INSERT INTO event_survey_responses (event_id, org_id, user_id, rating)
  VALUES ('08300000-0000-0000-0000-000000000020', '08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000012', 1)$$,
  '42501', NULL, 'someone who did not come cannot answer');
SELECT throws_ok($$INSERT INTO event_survey_responses (event_id, org_id, user_id, rating)
  VALUES ('08300000-0000-0000-0000-000000000020', '08aaaaaa-0000-0000-0000-000000000000', '08000000-0000-0000-0000-000000000011', 1)$$,
  '42501', NULL, 'nobody can answer as someone else');
SELECT is((SELECT count(*) FROM event_survey_responses), 0::bigint, 'members cannot read other people''s answers');

SELECT set_config('request.jwt.claims', '{"sub":"08000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is(public.event_survey_summary('08300000-0000-0000-0000-000000000020'),
  '{"average": 4.0, "comments": ["Good food"], "by_rating": {"4": 1}, "responses": 1}'::jsonb,
  'officers see the results without names');
SELECT is((SELECT count(*) FROM event_survey_responses), 0::bigint, 'officers do not see who answered what');

-- ═══ Weekly series (155) ═════════════════════════════════════
SELECT lives_ok($$INSERT INTO events (org_id, title, type, starts_at, status, created_by, series_id)
  VALUES ('08aaaaaa-0000-0000-0000-000000000000', 'Meeting 2', 'chapter_meeting', now() + interval '8 days', 'upcoming', '08000000-0000-0000-0000-000000000001', '08300000-0000-0000-0000-000000000001')$$,
  'an officer can create the next meeting in a weekly series');

SELECT * FROM finish();
ROLLBACK;
