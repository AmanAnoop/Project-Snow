-- GreekMatch photo files (migration 324).
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3240000-0000-0000-0000-00000000000' || g)::uuid, 'gm324-' || g || '@test.local' FROM generate_series(1, 2) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('c324aaaa-0000-0000-0000-000000000000', 'Photos', 'fraternity', 'C324ONE1', 'c324-one', '{"platform_modules":{"greekmatch":true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c324aaaa-0000-0000-0000-000000000000', ('c3240000-0000-0000-0000-00000000000' || g)::uuid, 'general_member', 'active' FROM generate_series(1, 2) g;
INSERT INTO greekmatch_birthdates (user_id, birth_date) VALUES ('c3240000-0000-0000-0000-000000000001', current_date - interval '21 years');
INSERT INTO greekmatch_profiles (user_id, org_id, display_name) VALUES
  ('c3240000-0000-0000-0000-000000000001', 'c324aaaa-0000-0000-0000-000000000000', 'P1');
-- As the server leaves them.
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('photos', 'greekmatch/c3240000-0000-0000-0000-000000000001/own.jpg'),
  ('photos', 'greekmatch/c3240000-0000-0000-0000-000000000002/theirs.jpg');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c3240000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('photos', 'greekmatch/c3240000-0000-0000-0000-000000000001/raw.jpg')$$,
  '42501', NULL, 'a file cannot be added around the server, even to your own folder');
SELECT is((SELECT count(*) FROM storage.objects WHERE name LIKE 'greekmatch/%'), 0::bigint, 'stored files are not read directly, your own included (migration 333)');
SELECT lives_ok($$UPDATE greekmatch_profiles SET photos = ARRAY['greekmatch/c3240000-0000-0000-0000-000000000001/own.jpg']$$,
  'your own stored photo can be listed');
SELECT throws_ok($$UPDATE greekmatch_profiles SET photos = ARRAY['greekmatch/c3240000-0000-0000-0000-000000000002/theirs.jpg']$$,
  '42501', NULL, 'not someone else''s');
SELECT throws_ok($$UPDATE greekmatch_profiles SET photos = ARRAY['greekmatch/c3240000-0000-0000-0000-000000000001/gone.jpg']$$,
  '42501', NULL, 'nor one that is not there');
SELECT throws_ok($$UPDATE greekmatch_profiles SET photos = ARRAY['https://example.com/a.jpg']$$,
  '42501', NULL, 'nor a web address');

SELECT throws_ok($$SELECT * FROM greekmatch_photo_files$$, '42501', NULL, 'which files were processed is not for members');
SELECT throws_ok($$INSERT INTO greekmatch_photo_files (path) VALUES ('greekmatch/c3240000-0000-0000-0000-000000000001/own.jpg')$$,
  '42501', NULL, 'and a member cannot vouch for one');

-- Files set aside for a report are the server's alone (migration 333).
RESET ROLE;
INSERT INTO storage.objects (bucket_id, name) VALUES ('photos', 'greekmatch-held/c3240000-0000-0000-0000-000000000001/kept.jpg');
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM storage.objects WHERE name LIKE 'greekmatch-held/%'), 0::bigint, 'not even the person whose they were sees them');
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('photos', 'greekmatch-held/c3240000-0000-0000-0000-000000000001/x.jpg')$$,
  '42501', NULL, 'or adds there');

SELECT * FROM finish();
ROLLBACK;
