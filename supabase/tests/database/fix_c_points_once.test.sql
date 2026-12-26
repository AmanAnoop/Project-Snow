-- One automatic points award per member and source (migration 285).
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('f393aaaa-0000-0000-0000-000000000000', 'Points chapter', 'fraternity', 'F393ONE1', 'f393-one');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('f3930000-0000-0000-0000-000000000001', 'f393aaaa-0000-0000-0000-000000000000', 'Member One', 'one@f393.test'),
  ('f3930000-0000-0000-0000-000000000002', 'f393aaaa-0000-0000-0000-000000000000', 'Member Two', 'two@f393.test');

SELECT lives_ok($$INSERT INTO member_point_entries (org_id, member_id, points, source_key)
  VALUES ('f393aaaa-0000-0000-0000-000000000000', 'f3930000-0000-0000-0000-000000000001', 2, 'checkin:e1')$$, 'the first award is kept');
SELECT throws_ok($$INSERT INTO member_point_entries (org_id, member_id, points, source_key)
  VALUES ('f393aaaa-0000-0000-0000-000000000000', 'f3930000-0000-0000-0000-000000000001', 5, 'checkin:e1')$$, '23505', NULL, 'the same source is refused');
SELECT lives_ok($$INSERT INTO member_point_entries (org_id, member_id, points, source_key)
  VALUES ('f393aaaa-0000-0000-0000-000000000000', 'f3930000-0000-0000-0000-000000000002', 2, 'checkin:e1')$$, 'another member gets the same event');
SELECT lives_ok($$INSERT INTO member_point_entries (org_id, member_id, points, source_key)
  VALUES ('f393aaaa-0000-0000-0000-000000000000', 'f3930000-0000-0000-0000-000000000001', 2, 'checkin:e2')$$, 'another event is another award');
SELECT lives_ok($$INSERT INTO member_point_entries (org_id, member_id, points, reason)
  VALUES ('f393aaaa-0000-0000-0000-000000000000', 'f3930000-0000-0000-0000-000000000001', 1, 'Manual'),
         ('f393aaaa-0000-0000-0000-000000000000', 'f3930000-0000-0000-0000-000000000001', 1, 'Manual')$$, 'manual entries may repeat');

SELECT * FROM finish();
ROLLBACK;
