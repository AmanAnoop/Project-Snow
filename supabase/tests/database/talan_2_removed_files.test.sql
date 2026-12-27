-- Removing a photo or document puts its stored file on the clean-up list, and files still in use stay (migration 327). Run with: supabase test db
-- People: 1 secretary, 2 member, 3 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3270000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p327-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a327aaaa-0000-0000-0000-000000000000', 'Clean chapter', 'fraternity', 'A327ONE1', 'a327-one'),
  ('a327bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A327TWO2', 'a327-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a327aaaa-0000-0000-0000-000000000000', 'a3270000-0000-0000-0000-000000000001', 'secretary', 'active'),
  ('a327aaaa-0000-0000-0000-000000000000', 'a3270000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a327bbbb-0000-0000-0000-000000000000', 'a3270000-0000-0000-0000-000000000003', 'owner', 'active');
DELETE FROM stored_file_cleanup;

-- ── Reading a saved address ──────────────────────────────────
SELECT is(stored_file_path('documents', stored), wanted, coalesce(stored, 'nothing') || ' gives ' || coalesce(wanted, 'nothing')) FROM (VALUES
  ('o/a b.pdf', 'o/a b.pdf'),
  ('storage:documents/o/a.pdf', 'o/a.pdf'),
  ('storage:photos/o/a.jpg', NULL),
  ('https://x.test/storage/v1/object/public/documents/o/a%20b%C3%A9.pdf', 'o/a bé.pdf'),
  ('https://x.test/storage/v1/object/sign/documents/o/a.pdf?token=z', 'o/a.pdf'),
  ('https://x.test/storage/v1/object/public/photos/o/a.jpg', NULL),
  ('https://national.test/documents/a.pdf', NULL),
  ('o/../p/a.pdf', NULL), ('/o/a.pdf', NULL), ('o//a.pdf', NULL), ('', NULL), (NULL, NULL)) AS t(stored, wanted);

-- What is on the list, without the chapter's folder.
CREATE FUNCTION pg_temp.list() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(bucket || ':' || replace(path, 'a327aaaa-0000-0000-0000-000000000000/', ''), ' ' ORDER BY bucket, path), 'empty') FROM public.stored_file_cleanup;
$$;
-- What the server is handed to remove, and it says each one is gone.
CREATE FUNCTION pg_temp.clean() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  SET LOCAL ROLE service_role;
  WITH c AS (SELECT * FROM public.claim_removed_files(50)), f AS (SELECT c.path, public.finish_removed_file(c.id) FROM c)
  SELECT coalesce(string_agg(replace(f.path, 'a327aaaa-0000-0000-0000-000000000000/', ''), ' ' ORDER BY f.path), 'nothing') INTO v FROM f;
  RESET ROLE;
  RETURN v;
END;
$$;

-- ── Photos ───────────────────────────────────────────────────
INSERT INTO photo_albums (id, org_id, title) VALUES ('a3271000-0000-0000-0000-000000000001', 'a327aaaa-0000-0000-0000-000000000000', 'Formal'), ('a3271000-0000-0000-0000-000000000002', 'a327aaaa-0000-0000-0000-000000000000', 'Retreat');
INSERT INTO photos (id, org_id, album_id, storage_path, url)
SELECT ('a3272000-0000-0000-0000-00000000000' || n)::uuid, 'a327aaaa-0000-0000-0000-000000000000', ('a3271000-0000-0000-0000-00000000000' || a)::uuid,
  'a327aaaa-0000-0000-0000-000000000000/' || f, 'a327aaaa-0000-0000-0000-000000000000/' || f
FROM (VALUES (1, 1, 'one.jpg'), (2, 1, 'two.jpg'), (3, 2, 'three.jpg'), (4, 2, 'three.jpg')) AS p(n, a, f);
DELETE FROM photos WHERE id = 'a3272000-0000-0000-0000-000000000001';
SELECT is(pg_temp.list(), 'photos:one.jpg', 'removing a photo lists its file once');
DELETE FROM photo_albums WHERE id = 'a3271000-0000-0000-0000-000000000001';
SELECT is(pg_temp.clean(), 'one.jpg two.jpg', 'removing an album lists the rest of its photos, and all of them go');
DELETE FROM photos WHERE id = 'a3272000-0000-0000-0000-000000000003';
SELECT is(pg_temp.clean(), 'nothing', 'a file another photo still uses stays');
SELECT is(pg_temp.list(), 'empty', 'and comes off the list');
DELETE FROM photos WHERE id = 'a3272000-0000-0000-0000-000000000004';
SELECT is(pg_temp.clean(), 'three.jpg', 'until that photo goes too');

-- ── Documents, with every version ────────────────────────────
INSERT INTO documents (id, org_id, title, storage_path, url, is_private, version) VALUES
  ('a3273000-0000-0000-0000-000000000001', 'a327aaaa-0000-0000-0000-000000000000', 'Bylaws', 'a327aaaa-0000-0000-0000-000000000000/v3.pdf', 'u', true, 3),
  ('a3273000-0000-0000-0000-000000000002', 'a327aaaa-0000-0000-0000-000000000000', 'Handbook', 'https://national.test/book', 'https://national.test/book', false, 1);
INSERT INTO document_versions (document_id, version, storage_path, url) VALUES
  ('a3273000-0000-0000-0000-000000000001', 1, '', 'https://x.test/storage/v1/object/public/documents/a327aaaa-0000-0000-0000-000000000000/v%201.pdf'),
  ('a3273000-0000-0000-0000-000000000001', 2, 'a327aaaa-0000-0000-0000-000000000000/v2.pdf', 'u'),
  ('a3273000-0000-0000-0000-000000000001', 9, 'a327bbbb-0000-0000-0000-000000000000/theirs.pdf', 'u');
INSERT INTO storage.objects (bucket_id, name) SELECT 'documents', 'a327aaaa-0000-0000-0000-000000000000/' || f FROM unnest(ARRAY['v 1.pdf', 'v2.pdf', 'v3.pdf', 'logo.png']) AS f;
CREATE FUNCTION pg_temp.opens(n int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a3270000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT coalesce(string_agg(split_part(name, '/', 2), ' ' ORDER BY name), 'none') INTO v FROM storage.objects WHERE bucket_id = 'documents' AND name LIKE 'a327aaaa%';
  RESET ROLE;
  RETURN v;
END;
$$;
DELETE FROM document_versions WHERE version = 2;
SELECT is(pg_temp.list(), 'documents:v2.pdf', 'removing one version lists its file');
DELETE FROM documents WHERE org_id = 'a327aaaa-0000-0000-0000-000000000000';
SELECT is(pg_temp.list(), 'documents:v 1.pdf documents:v2.pdf documents:v3.pdf', 'removing a document lists every version, but no outside link and no other chapter''s file');
SELECT is(pg_temp.opens(2), 'logo.png', 'a member can''t open a removed document''s files while they wait');
SELECT is(pg_temp.opens(1), 'logo.png', 'nor can the secretary');
SELECT is(pg_temp.clean(), 'v 1.pdf v2.pdf v3.pdf', 'and all of them go');

-- ── An older private version, saved as an encoded address ─────
INSERT INTO storage.objects (bucket_id, name) VALUES ('documents', 'a327aaaa-0000-0000-0000-000000000000/old minutes.pdf');
INSERT INTO documents (id, org_id, title, storage_path, url, is_private, version) VALUES
  ('a3273000-0000-0000-0000-000000000003', 'a327aaaa-0000-0000-0000-000000000000', 'Minutes', 'a327aaaa-0000-0000-0000-000000000000/now.pdf', 'u', true, 2);
INSERT INTO document_versions (document_id, version, storage_path, url) VALUES
  ('a3273000-0000-0000-0000-000000000003', 1, '', 'https://x.test/storage/v1/object/public/documents/a327aaaa-0000-0000-0000-000000000000/old%20minutes.pdf');
SELECT is(pg_temp.opens(2) LIKE '%old minutes%', false, 'a member can''t open it');
SELECT is(pg_temp.opens(1) LIKE '%old minutes%', true, 'the secretary can');
-- Another private document uses the same file, through a storage reference.
INSERT INTO documents (id, org_id, title, storage_path, url, is_private) VALUES
  ('a3273000-0000-0000-0000-000000000004', 'a327aaaa-0000-0000-0000-000000000000', 'Copy', 'storage:documents/a327aaaa-0000-0000-0000-000000000000/old minutes.pdf', '', true);
DELETE FROM document_versions WHERE document_id = 'a3273000-0000-0000-0000-000000000003';
SELECT is(pg_temp.list(), 'documents:old minutes.pdf', 'removing the version lists its file');
SELECT is(pg_temp.opens(1) LIKE '%old minutes%', true, 'which stays open while another document uses it');
SELECT is(pg_temp.opens(2) LIKE '%old minutes%', false, 'and stays private');
SELECT is(pg_temp.clean(), 'nothing', 'and is not removed');
DELETE FROM documents WHERE id IN ('a3273000-0000-0000-0000-000000000003', 'a3273000-0000-0000-0000-000000000004');
SELECT is(pg_temp.clean(), 'now.pdf old minutes.pdf', 'until the last one goes');
DELETE FROM storage.objects WHERE bucket_id = 'documents' AND name = 'a327aaaa-0000-0000-0000-000000000000/old minutes.pdf';

-- ── Brand files and task files ───────────────────────────────
INSERT INTO social_assets (id, org_id, title, file_url) VALUES ('a3274000-0000-0000-0000-000000000001', 'a327aaaa-0000-0000-0000-000000000000', 'Logo', 'a327aaaa-0000-0000-0000-000000000000/logo.png');
INSERT INTO documents (org_id, title, storage_path, url) VALUES ('a327aaaa-0000-0000-0000-000000000000', 'The logo', 'a327aaaa-0000-0000-0000-000000000000/logo.png', 'u');
DELETE FROM social_assets WHERE id = 'a3274000-0000-0000-0000-000000000001';
SELECT is(pg_temp.opens(2), 'logo.png v 1.pdf v2.pdf v3.pdf', 'a listed file that a document still uses stays open');
SELECT is(pg_temp.clean(), 'nothing', 'and is not removed');
INSERT INTO tasks (id, org_id, title, attachment_urls) VALUES ('a3275000-0000-0000-0000-000000000001', 'a327aaaa-0000-0000-0000-000000000000', 'Flyers', ARRAY[
  'a327aaaa-0000-0000-0000-000000000000/tasks/a3275000-0000-0000-0000-000000000001/a.pdf',
  'https://x.test/storage/v1/object/public/documents/a327aaaa-0000-0000-0000-000000000000/tasks/a3275000-0000-0000-0000-000000000001/b.pdf',
  'a327aaaa-0000-0000-0000-000000000000/minutes.pdf']);
UPDATE tasks SET title = 'Posters' WHERE id = 'a3275000-0000-0000-0000-000000000001';
UPDATE tasks SET attachment_urls = ARRAY['a327aaaa-0000-0000-0000-000000000000/tasks/a3275000-0000-0000-0000-000000000001/b.pdf'] WHERE id = 'a3275000-0000-0000-0000-000000000001';
SELECT is(pg_temp.list(), 'documents:tasks/a3275000-0000-0000-0000-000000000001/a.pdf', 'taking files off a task lists only one uploaded to it, and the same file written as a path is kept');
DELETE FROM tasks WHERE id = 'a3275000-0000-0000-0000-000000000001';
SELECT is((SELECT count(*) FROM stored_file_cleanup), 2::bigint, 'removing the task lists the other');
SELECT pg_temp.clean();

-- ── A file that can't be removed is tried again ──────────────
SELECT queue_removed_file('a327aaaa-0000-0000-0000-000000000000', 'documents', 'a327aaaa-0000-0000-0000-000000000000/stuck.pdf');
SET LOCAL ROLE service_role;
SELECT finish_removed_file(id, 'storage is down') FROM claim_removed_files(50);
SELECT is((SELECT count(*) FROM claim_removed_files(50)), 0::bigint, 'not straight away');
RESET ROLE;
SELECT is((SELECT attempts || ' ' || last_error || ' ' || (next_try_at - now())::text FROM stored_file_cleanup), '1 storage is down 01:00:00', 'but in an hour, with the reason kept');
UPDATE stored_file_cleanup SET next_try_at = now();
SELECT is(pg_temp.clean(), 'stuck.pdf', 'and then it goes');

-- ── A whole chapter ──────────────────────────────────────────
INSERT INTO photos (org_id, storage_path, url) VALUES ('a327aaaa-0000-0000-0000-000000000000', 'a327aaaa-0000-0000-0000-000000000000/last.jpg', 'u');
DELETE FROM organizations WHERE id = 'a327aaaa-0000-0000-0000-000000000000';
SELECT is(pg_temp.clean(), 'last.jpg logo.png', 'removing a chapter removes its files');

-- ── Only the server ──────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a3270000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT throws_ok('SELECT * FROM stored_file_cleanup', '42501', NULL, 'nobody reads the list');
SELECT throws_ok('SELECT * FROM claim_removed_files(1)', '42501', NULL, 'or takes files from it');
SELECT throws_ok('SELECT finish_removed_file(1)', '42501', NULL, 'or crosses one off');
SELECT throws_ok($$SELECT queue_removed_file('a327bbbb-0000-0000-0000-000000000000', 'documents', 'a327bbbb-0000-0000-0000-000000000000/x.pdf')$$, '42501', NULL, 'or adds one');
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT * FROM claim_removed_files(1)', '42501', NULL, 'nor can someone signed out');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
