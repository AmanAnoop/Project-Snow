-- Guests reply to an event by link (migration 279): who can reply, read and
-- let guests in, and that the address stays hidden until a guest is let in.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('a2710000-0000-0000-0000-000000000001', 'social-271@test.local'),
  ('a2710000-0000-0000-0000-000000000002', 'member-271@test.local'),
  ('a2710000-0000-0000-0000-000000000003', 'suspended-271@test.local'),
  ('a2710000-0000-0000-0000-000000000004', 'other-271@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a271aaaa-0000-0000-0000-000000000000', 'Guest chapter', 'fraternity', 'A2GUEST1', 'a2-guest-one'),
  ('a271bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A2GUEST2', 'a2-guest-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a271aaaa-0000-0000-0000-000000000000', 'a2710000-0000-0000-0000-000000000001', 'social_chair', 'active'),
  ('a271aaaa-0000-0000-0000-000000000000', 'a2710000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a271aaaa-0000-0000-0000-000000000000', 'a2710000-0000-0000-0000-000000000003', 'social_chair', 'suspended'),
  ('a271bbbb-0000-0000-0000-000000000000', 'a2710000-0000-0000-0000-000000000004', 'owner', 'active');
INSERT INTO events (id, org_id, title, type, starts_at, status, created_by, location, address, is_private, guest_link_replies) VALUES
  ('a2720000-0000-0000-0000-000000000001', 'a271aaaa-0000-0000-0000-000000000000', 'Open dinner', 'philanthropy', now() + interval '3 days', 'upcoming', 'a2710000-0000-0000-0000-000000000001', 'The house', '12 Elm St', false, true),
  ('a2720000-0000-0000-0000-000000000002', 'a271aaaa-0000-0000-0000-000000000000', 'Invite-only', 'philanthropy', now() + interval '3 days', 'upcoming', 'a2710000-0000-0000-0000-000000000001', 'The barn', '9 Oak Rd', true, true),
  ('a2720000-0000-0000-0000-000000000003', 'a271aaaa-0000-0000-0000-000000000000', 'Members only', 'philanthropy', now() + interval '3 days', 'upcoming', 'a2710000-0000-0000-0000-000000000001', 'The house', '12 Elm St', false, false),
  ('a2720000-0000-0000-0000-000000000004', 'a271aaaa-0000-0000-0000-000000000000', 'Already started', 'philanthropy', now() - interval '1 hour', 'upcoming', 'a2710000-0000-0000-0000-000000000001', 'The house', '12 Elm St', false, true),
  ('a2720000-0000-0000-0000-000000000005', 'a271aaaa-0000-0000-0000-000000000000', 'Cancelled', 'philanthropy', now() + interval '3 days', 'cancelled', 'a2710000-0000-0000-0000-000000000001', 'The house', '12 Elm St', false, true);

-- ── The server saves replies (service role) ─────────────────
SET LOCAL ROLE service_role;
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000001', 'a2740000-0000-0000-0000-000000000001', '  Sam Guest ', 'going') ->> 'status', 'going', 'a guest replies going');
SELECT is((SELECT name FROM event_guest_replies WHERE reply_key = 'a2740000-0000-0000-0000-000000000001'), 'Sam Guest', 'the name is saved trimmed');
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000001', 'a2740000-0000-0000-0000-000000000001', 'Sam Guest', 'maybe') ->> 'status', 'maybe', 'the same phone changes its answer');
SELECT is((SELECT count(*) FROM event_guest_replies WHERE event_id = 'a2720000-0000-0000-0000-000000000001'), 1::bigint, 'a repeated reply saves once');
SELECT throws_ok($$SELECT submit_guest_reply('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000001', 'Sam Guest', 'going')$$, '23505', NULL, 'one reply key cannot answer another event');
SELECT throws_ok($$SELECT submit_guest_reply('a2720000-0000-0000-0000-000000000001', 'a2740000-0000-0000-0000-000000000009', '   ', 'going')$$, '22023', NULL, 'a name is needed');
SELECT throws_ok($$SELECT submit_guest_reply('a2720000-0000-0000-0000-000000000001', 'a2740000-0000-0000-0000-000000000009', 'Ann', 'yes')$$, '22023', NULL, 'only going, maybe or declined');
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000003', 'a2740000-0000-0000-0000-000000000003', 'Ann', 'going'), NULL, 'an event with link replies off takes none');
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000004', 'a2740000-0000-0000-0000-000000000004', 'Ann', 'going'), NULL, 'an event that started takes none');
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000005', 'a2740000-0000-0000-0000-000000000005', 'Ann', 'going'), NULL, 'a cancelled event takes none');
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002', 'Kim Guest', 'going') ->> 'status', 'going', 'a guest replies to an invite-only event');

-- ── A guest sees no address until let in ────────────────────
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000001', 'a2740000-0000-0000-0000-000000000001') ->> 'location', 'The house', 'a public event shows its place, as its public page does');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002') ->> 'address', NULL, 'an invite-only event hides its address before the guest is let in');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002') ->> 'invite_only', 'true', 'the guest view says the event is invite-only');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002') ->> 'location', NULL, 'an invite-only event hides even its place');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', NULL) ->> 'address', NULL, 'no address without a reply');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000003', NULL), NULL, 'an event with link replies off shows nothing');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000005', NULL), NULL, 'a cancelled event shows nothing');
RESET ROLE;
INSERT INTO events (id, org_id, title, type, starts_at, status, created_by, guest_link_replies, rsvp_enabled) VALUES
  ('a2720000-0000-0000-0000-000000000006', 'a271aaaa-0000-0000-0000-000000000000', 'Draft', 'philanthropy', now() + interval '3 days', 'draft', 'a2710000-0000-0000-0000-000000000001', true, true),
  ('a2720000-0000-0000-0000-000000000007', 'a271aaaa-0000-0000-0000-000000000000', 'No replies', 'philanthropy', now() + interval '3 days', 'upcoming', 'a2710000-0000-0000-0000-000000000001', true, false),
  ('a2720000-0000-0000-0000-000000000008', 'a271aaaa-0000-0000-0000-000000000000', 'Full', 'philanthropy', now() + interval '3 days', 'upcoming', 'a2710000-0000-0000-0000-000000000001', true, true);
INSERT INTO event_guest_replies (event_id, org_id, reply_key, name, status)
  SELECT 'a2720000-0000-0000-0000-000000000008', 'a271aaaa-0000-0000-0000-000000000000', gen_random_uuid(), 'Guest ' || n, 'going' FROM generate_series(1, 1000) n;
SET LOCAL ROLE service_role;
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000006', 'a2740000-0000-0000-0000-000000000006', 'Ann', 'going'), NULL, 'a draft event takes no replies');
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000007', 'a2740000-0000-0000-0000-000000000007', 'Ann', 'going'), NULL, 'an event with replies off takes no link replies');
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000008', 'a2740000-0000-0000-0000-000000000008', 'Ann', 'going'), NULL, 'a full event takes no more');

SET LOCAL ROLE authenticated;

-- ── The social chair reads replies and lets a guest in ──────
SELECT set_config('request.jwt.claims', '{"sub":"a2710000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM event_guest_replies WHERE event_id IN ('a2720000-0000-0000-0000-000000000001', 'a2720000-0000-0000-0000-000000000002')), 2::bigint, 'the social chair sees the chapter''s guest replies');
SELECT lives_ok($$UPDATE event_guest_replies SET let_in = true WHERE name = 'Kim Guest'$$, 'the social chair lets a guest in');
SELECT throws_ok($$UPDATE event_guest_replies SET name = 'Changed' WHERE name = 'Kim Guest'$$, '42501', NULL, 'officers cannot change a guest''s words');
SELECT throws_ok($$INSERT INTO event_guest_replies (event_id, org_id, reply_key, name, status) VALUES ('a2720000-0000-0000-0000-000000000001', 'a271aaaa-0000-0000-0000-000000000000', 'a2740000-0000-0000-0000-000000000010', 'Fake', 'going')$$, '42501', NULL, 'nobody adds replies directly');
SELECT throws_ok($$SELECT submit_guest_reply('a2720000-0000-0000-0000-000000000001', 'a2740000-0000-0000-0000-000000000011', 'X', 'going')$$, '42501', NULL, 'a signed-in person cannot call the reply function');
SELECT throws_ok($$SELECT guest_reply_view('a2720000-0000-0000-0000-000000000001', NULL)$$, '42501', NULL, 'nor the guest view');
SELECT throws_ok($$SELECT reply_key FROM event_guest_replies$$, '42501', NULL, 'officers never read a guest''s reply key');
SELECT lives_ok($$UPDATE events SET guest_link_replies = true WHERE id = 'a2720000-0000-0000-0000-000000000003'$$, 'the social chair turns link replies on for an event');
SELECT is((SELECT guest_link_replies FROM events WHERE id = 'a2720000-0000-0000-0000-000000000003'), true, 'and it is saved');
SELECT lives_ok($$UPDATE events SET guest_link_replies = false WHERE id = 'a2720000-0000-0000-0000-000000000003'$$, 'and off again');

-- ── A plain member and a suspended officer see nothing ──────
SELECT set_config('request.jwt.claims', '{"sub":"a2710000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM event_guest_replies), 0::bigint, 'a plain member sees no guest replies');
UPDATE event_guest_replies SET let_in = true WHERE name = 'Sam Guest';
SELECT set_config('request.jwt.claims', '{"sub":"a2710000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM event_guest_replies), 0::bigint, 'a suspended social chair sees no guest replies');
UPDATE event_guest_replies SET let_in = true WHERE name = 'Sam Guest';

-- ── Another chapter sees nothing ────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2710000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM event_guest_replies), 0::bigint, 'another chapter sees no guest replies');
UPDATE event_guest_replies SET let_in = true WHERE name = 'Sam Guest';

-- ── A signed-out person gets nothing ────────────────────────
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT count(*) FROM event_guest_replies$$, '42501', NULL, 'a signed-out person cannot read guest replies');
SELECT throws_ok($$SELECT submit_guest_reply('a2720000-0000-0000-0000-000000000001', 'a2740000-0000-0000-0000-000000000012', 'X', 'going')$$, '42501', NULL, 'a signed-out person cannot call the reply function directly');
SELECT throws_ok($$SELECT guest_reply_view('a2720000-0000-0000-0000-000000000002', NULL)$$, '42501', NULL, 'nor the guest view');

RESET ROLE;
SELECT is((SELECT let_in FROM event_guest_replies WHERE reply_key = 'a2740000-0000-0000-0000-000000000001'), false, 'nobody but the social chair let the first guest in');
SELECT is((SELECT let_in_by FROM event_guest_replies WHERE reply_key = 'a2740000-0000-0000-0000-000000000002'), 'a2710000-0000-0000-0000-000000000001'::uuid, 'who let the guest in is recorded');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002') ->> 'address', '9 Oak Rd', 'once let in, the guest sees the address');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000001') ->> 'address', NULL, 'another guest''s key does not');
UPDATE events SET guest_link_replies = false WHERE id = 'a2720000-0000-0000-0000-000000000002';
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002') ->> 'address', '9 Oak Rd', 'a let-in guest still sees it after new replies are turned off');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', NULL), NULL, 'but nobody new sees the event');
UPDATE events SET guest_link_replies = true WHERE id = 'a2720000-0000-0000-0000-000000000002';
SET LOCAL ROLE service_role;
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002', 'Kim Guest', 'maybe') ->> 'let_in', 'true', 'changing only the answer keeps a guest let in');
SELECT is(submit_guest_reply('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002', 'Someone Else', 'going') ->> 'let_in', 'false', 'a new name must be let in again');
SELECT is(guest_reply_view('a2720000-0000-0000-0000-000000000002', 'a2740000-0000-0000-0000-000000000002') ->> 'address', NULL, 'and no longer sees the address');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
