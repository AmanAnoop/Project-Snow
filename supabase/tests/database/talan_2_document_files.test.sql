-- A document's stored file opens for the people who can read the document (migration 325). Run with: supabase test db
-- People: 1 secretary, 2 member with a documents seat, 3 member, 4 suspended secretary, 5 another chapter's owner, 6 a member who
-- lists someone else's file under their own document.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3250000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p325-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a325aaaa-0000-0000-0000-000000000000', 'Files chapter', 'fraternity', 'A325ONE1', 'a325-one'),
  ('a325bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A325TWO2', 'a325-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a325aaaa-0000-0000-0000-000000000000', 'a3250000-0000-0000-0000-000000000001', 'secretary', 'active'),
  ('a325aaaa-0000-0000-0000-000000000000', 'a3250000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a325aaaa-0000-0000-0000-000000000000', 'a3250000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a325aaaa-0000-0000-0000-000000000000', 'a3250000-0000-0000-0000-000000000004', 'secretary', 'suspended'),
  ('a325bbbb-0000-0000-0000-000000000000', 'a3250000-0000-0000-0000-000000000005', 'owner', 'active'),
  ('a325aaaa-0000-0000-0000-000000000000', 'a3250000-0000-0000-0000-000000000006', 'general_member', 'active');
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a3251000-0000-0000-0000-000000000001', 'a325aaaa-0000-0000-0000-000000000000', 'p325_files', 'Files');
INSERT INTO position_permissions (position_id, permission) VALUES ('a3251000-0000-0000-0000-000000000001', 'manage_documents');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES ('a325aaaa-0000-0000-0000-000000000000', 'a3251000-0000-0000-0000-000000000001', 'a3250000-0000-0000-0000-000000000002');

-- Two documents, each now at version 2, and a task's file that belongs to no document.
INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
SELECT 'documents', 'a325aaaa-0000-0000-0000-000000000000/' || f, 'a3250000-0000-0000-0000-000000000001', 'a3250000-0000-0000-0000-000000000001'
FROM unnest(ARRAY['open1.pdf', 'open2.pdf', 'private1.pdf', 'private2.pdf', 'tasks/flyer.pdf']) AS f;
INSERT INTO documents (id, org_id, title, storage_path, url, uploaded_by, is_private, version) VALUES
  ('a3252000-0000-0000-0000-000000000001', 'a325aaaa-0000-0000-0000-000000000000', 'Open', 'a325aaaa-0000-0000-0000-000000000000/open2.pdf', 'u', 'a3250000-0000-0000-0000-000000000001', false, 2),
  ('a3252000-0000-0000-0000-000000000002', 'a325aaaa-0000-0000-0000-000000000000', 'Private', 'a325aaaa-0000-0000-0000-000000000000/private2.pdf', 'u', 'a3250000-0000-0000-0000-000000000001', true, 2);
INSERT INTO document_versions (document_id, version, storage_path, url) VALUES
  ('a3252000-0000-0000-0000-000000000001', 1, 'a325aaaa-0000-0000-0000-000000000000/open1.pdf', 'u'),
  ('a3252000-0000-0000-0000-000000000002', 1, 'a325aaaa-0000-0000-0000-000000000000/private1.pdf', 'u');

-- The files person n can open. A signed link asks the same rule.
CREATE FUNCTION pg_temp.opens(n int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3250000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  SELECT coalesce(string_agg(replace(regexp_replace(name, '^.*/', ''), '.pdf', ''), ' ' ORDER BY name), 'none') INTO v
  FROM storage.objects WHERE bucket_id = 'documents' AND name LIKE 'a325aaaa%';
  RESET ROLE;
  RETURN v;
END;
$$;
SELECT is(pg_temp.opens(1), 'open1 open2 private1 private2 flyer', 'the secretary opens every version');
SELECT is(pg_temp.opens(2), 'open1 open2 private1 private2 flyer', 'so does a member with a documents seat');
SELECT is(pg_temp.opens(3), 'open1 open2 flyer', 'a member opens no version of a private document');
SELECT is(pg_temp.opens(4), 'open1 open2 flyer', 'a suspended secretary opens no private document, only what a member does');
SELECT is(pg_temp.opens(5), 'none', 'nor does another chapter''s owner');
SELECT is(pg_temp.opens(0), 'none', 'nor someone signed out');

-- Listing a private file under a document of one's own opens nothing.
SELECT set_config('request.jwt.claims', '{"sub":"a3250000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$INSERT INTO documents (org_id, title, storage_path, url, uploaded_by, is_private) VALUES
  ('a325aaaa-0000-0000-0000-000000000000', 'Mine', 'a325aaaa-0000-0000-0000-000000000000/private2.pdf', 'u', 'a3250000-0000-0000-0000-000000000006', false)$$, 'a member adds a document of their own');
RESET ROLE;
SELECT is(pg_temp.opens(6), 'open1 open2 flyer', 'which does not open a private file');

-- The file follows the document when it changes.
UPDATE documents SET is_private = false WHERE id = 'a3252000-0000-0000-0000-000000000002';
SELECT is(pg_temp.opens(3), 'open1 open2 private1 private2 flyer', 'a document that is no longer private opens for members');
UPDATE documents SET is_private = true WHERE id = 'a3252000-0000-0000-0000-000000000001';
SELECT is(pg_temp.opens(3), 'private1 private2 flyer', 'and one made private closes, older versions included');

-- ── Older rows ───────────────────────────────────────────────
-- Each holds its file as a full address or a storage reference, in one column or the other.
SELECT is(public.stored_file_path('documents', stored), path, 'reads ' || coalesce(stored, 'nothing')) FROM (VALUES
  ('o/a b.pdf', 'o/a b.pdf'), (' o/a.pdf ', 'o/a.pdf'), ('storage:documents/o/a.pdf', 'o/a.pdf'),
  ('https://x.supabase.co/storage/v1/object/public/documents/o/a%20b%C3%A9.pdf', 'o/a bé.pdf'),
  ('HTTPS://x.supabase.co/storage/v1/object/sign/documents/o/a.pdf?token=t', 'o/a.pdf'),
  ('http://x.supabase.co/storage/v1/object/authenticated/documents/o%2Fa.pdf#page=2', 'o/a.pdf'),
  ('https://x.supabase.co/storage/v1/object/public/photos/o/a.pdf', NULL), ('https://national.test/handbook', NULL),
  ('https://x.supabase.co/storage/v1/object/public/documents/o/%2e%2e/a.pdf', NULL), ('storage:photos/o/a.pdf', NULL), ('o/../a.pdf', NULL), ('', NULL), (NULL, NULL)) AS t(stored, path);

INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
SELECT 'documents', 'a325aaaa-0000-0000-0000-000000000000/' || f, 'a3250000-0000-0000-0000-000000000001', 'a3250000-0000-0000-0000-000000000001'
FROM unnest(ARRAY['w 1.pdf', 'w2.pdf', 'w3.pdf', 'w 4.pdf', 'w5.pdf', 'w6.pdf']) AS f;
CREATE FUNCTION pg_temp.address(kind text, f text) RETURNS text LANGUAGE sql AS $$ SELECT 'https://x.supabase.co/storage/v1/object/' || kind || '/documents/a325aaaa-0000-0000-0000-000000000000/' || f $$;
INSERT INTO documents (id, org_id, title, storage_path, url, uploaded_by, is_private, version) VALUES
  ('a3252000-0000-0000-0000-000000000011', 'a325aaaa-0000-0000-0000-000000000000', 'Address as path', pg_temp.address('public', 'w%201.pdf'), '', 'a3250000-0000-0000-0000-000000000001', true, 2),
  ('a3252000-0000-0000-0000-000000000012', 'a325aaaa-0000-0000-0000-000000000000', 'Only an address', '', pg_temp.address('sign', 'w2.pdf?token=t'), 'a3250000-0000-0000-0000-000000000001', true, 2),
  ('a3252000-0000-0000-0000-000000000013', 'a325aaaa-0000-0000-0000-000000000000', 'A reference', 'storage:documents/a325aaaa-0000-0000-0000-000000000000/w3.pdf', '', 'a3250000-0000-0000-0000-000000000001', true, 2);
INSERT INTO document_versions (document_id, version, storage_path, url) VALUES
  ('a3252000-0000-0000-0000-000000000011', 1, pg_temp.address('public', 'w%204.pdf'), ''),
  ('a3252000-0000-0000-0000-000000000012', 1, '', pg_temp.address('authenticated', 'w5.pdf')),
  ('a3252000-0000-0000-0000-000000000013', 1, 'storage:documents/a325aaaa-0000-0000-0000-000000000000/w6.pdf', '');
CREATE FUNCTION pg_temp.older(n int) RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM regexp_matches(pg_temp.opens(n), '(^| )w', 'g') $$;
SELECT is(pg_temp.older(n), expected, who || ' opens ' || expected || ' of the six files of older private documents')
FROM (VALUES (1, 6::bigint, 'the secretary'), (2, 6, 'a member with a documents seat'), (3, 0, 'a member'), (4, 0, 'a suspended secretary'), (5, 0, 'another chapter''s owner'), (0, 0, 'someone signed out')) AS t(n, expected, who);
UPDATE documents SET is_private = false WHERE title = 'Address as path';
SELECT is(pg_temp.older(3), 2::bigint, 'and both versions open for a member once the document isn''t private');

SELECT * FROM finish();
ROLLBACK;
