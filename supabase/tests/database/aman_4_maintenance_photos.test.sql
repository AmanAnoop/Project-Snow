-- Repair photos (migration 287): who can attach a repair photo, and who can open it.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('a2810000-0000-0000-0000-000000000001', 'alex-281@test.local'),
  ('a2810000-0000-0000-0000-000000000002', 'blake-281@test.local'),
  ('a2810000-0000-0000-0000-000000000003', 'vp-281@test.local'),
  ('a2810000-0000-0000-0000-000000000004', 'other-281@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a281aaaa-0000-0000-0000-000000000000', 'Repair chapter', 'fraternity', 'A4FIX001', 'a4-fix-one'),
  ('a281bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A4FIX002', 'a4-fix-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a281aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000001', 'general_member', 'active'),
  ('a281aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a281aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000003', 'vice_president', 'active'),
  ('a281bbbb-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000004', 'owner', 'active');
INSERT INTO maintenance_requests (id, org_id, submitted_by, description, priority, status) VALUES
  ('a2811111-0000-0000-0000-000000000001', 'a281aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000001', 'Leak under the sink', 'medium', 'open'),
  ('a2811111-0000-0000-0000-000000000002', 'a281aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000002', 'Broken window', 'high', 'open');

INSERT INTO auth.users (id, email) VALUES ('a2810000-0000-0000-0000-000000000005', 'suspended-281@test.local');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a281aaaa-0000-0000-0000-000000000000', 'a2810000-0000-0000-0000-000000000005', 'vice_president', 'suspended');
-- Stored photos: 0e, 1e and 5e by Alex, 2e by Blake, 4e by the vice president, and an album photo.
INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
SELECT 'photos', 'a281aaaa-0000-0000-0000-000000000000/' || path, owner::uuid, owner FROM (VALUES
  ('maintenance/0e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg', 'a2810000-0000-0000-0000-000000000001'),
  ('maintenance/1e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg', 'a2810000-0000-0000-0000-000000000001'),
  ('maintenance/5e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg', 'a2810000-0000-0000-0000-000000000001'),
  ('maintenance/2e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg', 'a2810000-0000-0000-0000-000000000002'),
  ('maintenance/4e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg', 'a2810000-0000-0000-0000-000000000003'),
  ('album/party.jpg', 'a2810000-0000-0000-0000-000000000003')) AS f(path, owner);
-- The repair photos the signed-in person can open, by their first two characters.
CREATE FUNCTION pg_temp.opens() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(left(split_part(name, '/', 3), 2), ' ' ORDER BY name) FROM storage.objects
  WHERE bucket_id = 'photos' AND name LIKE 'a281aaaa%/maintenance/%';
$$;

SET LOCAL ROLE authenticated;

-- ── Before anything is attached, only the uploader opens it ─
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is(pg_temp.opens(), '0e 1e 5e', 'Alex opens their own uploads');
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is(pg_temp.opens(), '4e', 'an officer opens nothing that was not sent');
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT throws_ok($$INSERT INTO maintenance_photos (request_id, org_id, path) VALUES
  ('a2811111-0000-0000-0000-000000000002', 'a281aaaa-0000-0000-0000-000000000000', 'a281aaaa-0000-0000-0000-000000000000/maintenance/5e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg')$$,
  '42501', NULL, 'nobody attaches a photo someone else uploaded');
SELECT throws_ok($$INSERT INTO maintenance_photos (request_id, org_id, path) VALUES
  ('a2811111-0000-0000-0000-000000000002', 'a281aaaa-0000-0000-0000-000000000000', 'a281aaaa-0000-0000-0000-000000000000/maintenance/9e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg')$$,
  '42501', NULL, 'or a photo that was never uploaded');

-- ── The member who filed it attaches a photo ───────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO maintenance_photos (request_id, org_id, path) VALUES
  ('a2811111-0000-0000-0000-000000000001', 'a281aaaa-0000-0000-0000-000000000000', 'a281aaaa-0000-0000-0000-000000000000/maintenance/0e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg')$$,
  'the member who filed the request attaches a photo');
SELECT is((SELECT count(*) FROM maintenance_photos), 1::bigint, 'they see their own photo');
SELECT throws_ok($$INSERT INTO maintenance_photos (request_id, org_id, path) VALUES
  ('a2811111-0000-0000-0000-000000000001', 'a281aaaa-0000-0000-0000-000000000000', 'a281aaaa-0000-0000-0000-000000000000/maintenance/1e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg')$$,
  '23505', NULL, 'one photo per request');
SELECT throws_ok($$INSERT INTO maintenance_photos (request_id, org_id, path) VALUES
  ('a2811111-0000-0000-0000-000000000002', 'a281aaaa-0000-0000-0000-000000000000', 'a281aaaa-0000-0000-0000-000000000000/maintenance/2e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg')$$,
  '42501', NULL, 'nobody attaches a photo to someone else''s request');
SELECT is((SELECT count(*) FROM maintenance_photos WHERE request_id = 'a2811111-0000-0000-0000-000000000002'), 0::bigint, 'nothing was attached to it');
UPDATE maintenance_photos SET path = 'x' WHERE request_id = 'a2811111-0000-0000-0000-000000000001';
DELETE FROM maintenance_photos WHERE request_id = 'a2811111-0000-0000-0000-000000000001';

-- ── The path must be in the chapter's maintenance folder ───
RESET ROLE;
SELECT throws_ok($$INSERT INTO maintenance_photos (request_id, org_id, path) VALUES
  ('a2811111-0000-0000-0000-000000000002', 'a281aaaa-0000-0000-0000-000000000000', 'a281bbbb-0000-0000-0000-000000000000/maintenance/3e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg')$$,
  '23514', NULL, 'a path in another chapter''s folder is refused');
SELECT throws_ok($$INSERT INTO maintenance_photos (request_id, org_id, path) VALUES
  ('a2811111-0000-0000-0000-000000000002', 'a281aaaa-0000-0000-0000-000000000000', 'a281aaaa-0000-0000-0000-000000000000/albums/3e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg')$$,
  '23514', NULL, 'a path outside the maintenance folder is refused');
SET LOCAL ROLE authenticated;

-- ── Another plain member sees nothing of it ────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM maintenance_photos), 0::bigint, 'another member does not see the photo');

-- ── An officer who handles repairs sees it ─────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM maintenance_photos), 1::bigint, 'the vice president sees the photo');
SELECT throws_ok($$INSERT INTO maintenance_photos (request_id, org_id, path) VALUES
  ('a2811111-0000-0000-0000-000000000002', 'a281aaaa-0000-0000-0000-000000000000', 'a281aaaa-0000-0000-0000-000000000000/maintenance/4e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg')$$,
  '42501', NULL, 'an officer cannot attach a photo to a member''s request');

-- ── Another chapter and signed-out people get nothing ──────
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM maintenance_photos), 0::bigint, 'another chapter does not see the photo');

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT count(*) FROM maintenance_photos$$, '42501', NULL, 'a signed-out person cannot read photos');

-- ── The stored photo, once Alex's is attached ──────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is(pg_temp.opens(), '0e 1e 5e', 'the member who filed it opens it');
UPDATE storage.objects SET name = 'a281aaaa-0000-0000-0000-000000000000/maintenance/swapped.jpg' WHERE name LIKE '%/maintenance/0e%';
SELECT is(pg_temp.opens(), '0e 1e 5e', 'and cannot swap it afterwards');
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is(pg_temp.opens(), '0e 4e', 'an officer who handles repairs opens the attached one');
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is(pg_temp.opens(), '2e', 'another member opens only their own upload');
SELECT is((SELECT count(*) FROM storage.objects WHERE name LIKE 'a281aaaa%/album/%'), 1::bigint, 'album photos are open to the chapter as before');
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is(pg_temp.opens(), NULL, 'a suspended officer opens none');
SELECT set_config('request.jwt.claims', '{"sub":"a2810000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is(pg_temp.opens(), NULL, 'nor does another chapter');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is(pg_temp.opens(), NULL, 'nor a signed-out person');

RESET ROLE;
SELECT is((SELECT path FROM maintenance_photos WHERE request_id = 'a2811111-0000-0000-0000-000000000001'),
  'a281aaaa-0000-0000-0000-000000000000/maintenance/0e4c2b8a-1d3f-4a5b-9c6d-7e8f9a0b1c2d.jpg', 'nobody changed or removed the photo');

SELECT * FROM finish();
ROLLBACK;
