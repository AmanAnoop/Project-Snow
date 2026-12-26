-- House builder layout (migration 280): who can read and change a chapter's
-- drawn house, and the rules a placed room must follow.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('a2800000-0000-0000-0000-000000000001', 'house-280@test.local'),
  ('a2800000-0000-0000-0000-000000000002', 'member-280@test.local'),
  ('a2800000-0000-0000-0000-000000000003', 'suspended-280@test.local'),
  ('a2800000-0000-0000-0000-000000000004', 'other-280@test.local'),
  ('a2800000-0000-0000-0000-000000000005', 'treasurer-280@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a280aaaa-0000-0000-0000-000000000000', 'House chapter', 'fraternity', 'A4HOUSE1', 'a4-house-one'),
  ('a280bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A4HOUSE2', 'a4-house-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a280aaaa-0000-0000-0000-000000000000', 'a2800000-0000-0000-0000-000000000001', 'vice_president', 'active'),
  ('a280aaaa-0000-0000-0000-000000000000', 'a2800000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a280aaaa-0000-0000-0000-000000000000', 'a2800000-0000-0000-0000-000000000003', 'vice_president', 'suspended'),
  ('a280bbbb-0000-0000-0000-000000000000', 'a2800000-0000-0000-0000-000000000004', 'owner', 'active'),
  ('a280aaaa-0000-0000-0000-000000000000', 'a2800000-0000-0000-0000-000000000005', 'treasurer', 'active');
INSERT INTO housing_rooms (id, org_id, room_number, capacity, floor) VALUES
  ('a2810000-0000-0000-0000-000000000001', 'a280aaaa-0000-0000-0000-000000000000', '101', 2, 1),
  ('a2810000-0000-0000-0000-000000000002', 'a280aaaa-0000-0000-0000-000000000000', '102', 2, 1),
  ('a2810000-0000-0000-0000-000000000003', 'a280bbbb-0000-0000-0000-000000000000', 'B1', 1, 1);

SET LOCAL ROLE authenticated;

-- ── Someone with the housing permission draws the house ────
SELECT set_config('request.jwt.claims', '{"sub":"a2800000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO housing_layouts (org_id, template, floors, cols, rows, revision)
  VALUES ('a280aaaa-0000-0000-0000-000000000000', 'two_story', 2, 12, 6, 99)$$, 'the vice president draws a two-story house');
SELECT is((SELECT revision FROM housing_layouts WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 0::bigint, 'a new house starts at revision 0, whatever was sent');
SELECT is(public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000001', 0, 1, 0, 0, 3, 2)->>'status', 'saved', 'places room 101');
SELECT is((SELECT revision FROM housing_layouts WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 1::bigint, 'placing a room moves the revision on');
SELECT is(public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 0, 1, 3, 0, 3, 2)->>'status', 'conflict', 'an old revision is refused, nothing saved');
SELECT is((SELECT count(*) FROM housing_room_spots WHERE room_id = 'a2810000-0000-0000-0000-000000000002'), 0::bigint, 'the refused room is still in the tray');
SELECT throws_ok($$SELECT public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 1, 1, 2, 1, 3, 2)$$, '23P01', 'That spot overlaps another room.', 'rooms on one floor cannot overlap');
SELECT throws_ok($$SELECT public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 1, 1, 10, 0, 3, 2)$$, '23514', 'That room would be outside the house.', 'a room has to fit the grid');
SELECT throws_ok($$SELECT public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 1, 3, 0, 0, 3, 2)$$, '23514', 'That room would be outside the house.', 'a room has to be on a floor the house has');
SELECT is(public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 1, 1, 3, 0, 3, 2)->>'status', 'saved', 'a room right next to another fits');
SELECT is(public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 2, 2, 0, 0, 3, 2)->>'status', 'saved', 'the same box on another floor fits');
SELECT throws_ok($$SELECT public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000003', 3, 1, 6, 0, 2, 2)$$, '23514', 'That room is not in this chapter.', 'another chapter''s room cannot be placed here');
SELECT throws_ok($$UPDATE housing_layouts SET floors = 1 WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'$$, '23514', NULL, 'the house cannot shrink past a placed room');
SELECT lives_ok($$UPDATE housing_layouts SET revision = 0, cols = 14 WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'$$, 'the house can grow');
SELECT is((SELECT revision FROM housing_layouts WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 4::bigint, 'the revision cannot be set back by hand');
SELECT is(public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 4, NULL, NULL, NULL, NULL, NULL)->>'status', 'saved', 'a room goes back to the tray');
SELECT is((SELECT count(*) FROM housing_room_spots WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 1::bigint, 'only room 101 is still placed');

-- ── The treasurer also has the housing permission ──────────
SELECT set_config('request.jwt.claims', '{"sub":"a2800000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is(public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 5, 1, 3, 0, 3, 2)->>'status', 'saved', 'the treasurer places a room');

-- ── A plain member sees the house and changes nothing ──────
SELECT set_config('request.jwt.claims', '{"sub":"a2800000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM housing_room_spots WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 2::bigint, 'a member sees where the rooms are');
SELECT is((SELECT floors FROM housing_layouts WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 2, 'a member sees the house');
SELECT throws_ok($$SELECT public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 6, 1, 6, 0, 3, 2)$$, '42501', NULL, 'a member cannot move a room');
SELECT throws_ok($$INSERT INTO housing_room_spots (room_id, org_id, floor, x, y, w, h) VALUES ('a2810000-0000-0000-0000-000000000001', 'a280aaaa-0000-0000-0000-000000000000', 2, 6, 0, 1, 1)$$, '42501', NULL, 'a member cannot write a room spot directly');
UPDATE housing_room_spots SET x = 8 WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000';
DELETE FROM housing_room_spots WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000';
UPDATE housing_layouts SET floors = 8 WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000';

-- ── A suspended officer cannot change it ───────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2800000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 6, 1, 6, 0, 3, 2)$$, '42501', NULL, 'a suspended vice president cannot move a room');
DELETE FROM housing_room_spots WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000';

-- ── Another chapter and signed-out people get nothing ──────
SELECT set_config('request.jwt.claims', '{"sub":"a2800000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM housing_room_spots WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 0::bigint, 'another chapter does not see the rooms');
SELECT is((SELECT count(*) FROM housing_layouts WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 0::bigint, 'another chapter does not see the house');
SELECT throws_ok($$SELECT public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 6, 1, 6, 0, 3, 2)$$, '42501', NULL, 'another chapter cannot move a room');
DELETE FROM housing_room_spots WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000';

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT count(*) FROM housing_room_spots$$, '42501', NULL, 'a signed-out person cannot read room spots');
SELECT throws_ok($$SELECT public.place_housing_room('a280aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 6, 1, 6, 0, 3, 2)$$, '42501', NULL, 'a signed-out person cannot move a room');

RESET ROLE;
SELECT is((SELECT count(*) FROM housing_room_spots WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 2::bigint, 'none of them moved or removed a room');
SELECT is((SELECT floors FROM housing_layouts WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 2, 'none of them changed the house');

-- ── Deleting a room from the list takes it off the drawing ─
DELETE FROM housing_rooms WHERE id = 'a2810000-0000-0000-0000-000000000002';
SELECT is((SELECT count(*) FROM housing_room_spots WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 1::bigint, 'the deleted room is gone from the drawing');
SELECT is((SELECT revision FROM housing_layouts WHERE org_id = 'a280aaaa-0000-0000-0000-000000000000'), 7::bigint, 'and the revision moved on');

SELECT * FROM finish();
ROLLBACK;
