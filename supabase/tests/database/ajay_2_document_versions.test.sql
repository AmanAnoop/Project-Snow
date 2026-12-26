-- Saving a new document version in one step (migration 291). Run with: supabase test db
-- People: 1 secretary, 2 member with a documents seat, 3 plain member, 4 suspended secretary,
-- 5 another chapter's owner. Signed out is null.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email, email_confirmed_at)
SELECT ('a2860000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p286-' || g || '@test.local', now() FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a286aaaa-0000-0000-0000-000000000000', 'Files chapter', 'fraternity', 'A286ONE1', 'a286-one'),
  ('a286bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A286TWO2', 'a286-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a286aaaa-0000-0000-0000-000000000000', 'a2860000-0000-0000-0000-000000000001', 'secretary', 'active'),
  ('a286aaaa-0000-0000-0000-000000000000', 'a2860000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a286aaaa-0000-0000-0000-000000000000', 'a2860000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a286aaaa-0000-0000-0000-000000000000', 'a2860000-0000-0000-0000-000000000004', 'secretary', 'suspended'),
  ('a286bbbb-0000-0000-0000-000000000000', 'a2860000-0000-0000-0000-000000000005', 'owner', 'active');
INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('a2861000-0000-0000-0000-000000000001', 'a286aaaa-0000-0000-0000-000000000000', 'p286_files', 'Files');
INSERT INTO position_permissions (position_id, permission) VALUES ('a2861000-0000-0000-0000-000000000001', 'manage_documents');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a286aaaa-0000-0000-0000-000000000000', 'a2861000-0000-0000-0000-000000000001', 'a2860000-0000-0000-0000-000000000002');
INSERT INTO documents (id, org_id, title, storage_path, url, uploaded_by) VALUES
  ('a2862000-0000-0000-0000-000000000001', 'a286aaaa-0000-0000-0000-000000000000', 'Bylaws', 'a286aaaa-0000-0000-0000-000000000000/v1.pdf', 'u1', 'a2860000-0000-0000-0000-000000000001');

CREATE FUNCTION pg_temp.act_as(n int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF n IS NULL THEN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); SET LOCAL ROLE anon;
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a2860000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
  END IF;
END $$;
CREATE FUNCTION pg_temp.save(expected int, file text, chapter text DEFAULT 'a286aaaa-0000-0000-0000-000000000000') RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT save_document_version(%L, %s, %L, %L, 10, %L)', 'a2862000-0000-0000-0000-000000000001', coalesce(expected::text, 'NULL'), chapter || '/' || file, 'u', 'application/pdf')
$$;
CREATE FUNCTION pg_temp.state() RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT version || ' ' || split_part(storage_path, '/', 2) FROM documents WHERE id = 'a2862000-0000-0000-0000-000000000001')
    || ' | ' || coalesce((SELECT string_agg(version || ' ' || split_part(storage_path, '/', 2), ',' ORDER BY version) FROM document_versions WHERE document_id = 'a2862000-0000-0000-0000-000000000001'), '')
$$;

SELECT pg_temp.act_as(3); SELECT throws_ok(pg_temp.save(1, 'x.pdf'), 'P0002', NULL, 'a plain member is refused'); RESET ROLE;
SELECT pg_temp.act_as(4); SELECT throws_ok(pg_temp.save(1, 'x.pdf'), 'P0002', NULL, 'a suspended secretary is refused'); RESET ROLE;
SELECT pg_temp.act_as(5); SELECT throws_ok(pg_temp.save(1, 'x.pdf'), 'P0002', NULL, 'another chapter is refused'); RESET ROLE;
SELECT pg_temp.act_as(NULL); SELECT throws_ok(pg_temp.save(1, 'x.pdf'), '42501', NULL, 'someone signed out is refused'); RESET ROLE;
SELECT is(pg_temp.state(), '1 v1.pdf | ', 'and nothing changed');

SELECT pg_temp.act_as(1); SELECT lives_ok(pg_temp.save(1, 'v2.pdf'), 'a secretary saves version 2'); RESET ROLE;
SELECT is(pg_temp.state(), '2 v2.pdf | 1 v1.pdf', 'the document moved on and version 1 is in its history');
SELECT is((SELECT uploaded_by FROM documents WHERE id = 'a2862000-0000-0000-0000-000000000001'), 'a2860000-0000-0000-0000-000000000001'::uuid, 'under the name of who saved it');

SELECT pg_temp.act_as(1); SELECT lives_ok(pg_temp.save(1, 'v2.pdf'), 'the same save sent again is fine'); RESET ROLE;
SELECT is(pg_temp.state(), '2 v2.pdf | 1 v1.pdf', 'and adds nothing');

SELECT pg_temp.act_as(2); SELECT throws_ok(pg_temp.save(1, 'late.pdf'), 'PT409', NULL, 'replacing an older version is a conflict');
SELECT throws_ok(pg_temp.save(NULL, 'late.pdf'), 'PT409', NULL, 'so is not saying which version'); RESET ROLE;
SELECT pg_temp.act_as(1); SELECT throws_ok(pg_temp.save(2, 'x.pdf', 'a286bbbb-0000-0000-0000-000000000000'), 'P0001', NULL, 'the file must be the chapter''s own'); RESET ROLE;
SELECT is(pg_temp.state(), '2 v2.pdf | 1 v1.pdf', 'and nothing changed');

SELECT pg_temp.act_as(2); SELECT lives_ok(pg_temp.save(2, 'v3.pdf'), 'someone with a documents seat saves version 3'); RESET ROLE;
SELECT is(pg_temp.state(), '3 v3.pdf | 1 v1.pdf,2 v2.pdf', 'with the history in order');

CREATE FUNCTION pg_temp.fail_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'history is down'; END $$;
CREATE TRIGGER fail_history BEFORE INSERT ON document_versions FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_history();
SELECT pg_temp.act_as(1); SELECT throws_ok(pg_temp.save(3, 'v4.pdf'), 'P0001', 'history is down', 'when the history can''t be saved, nothing is'); RESET ROLE;
SELECT is(pg_temp.state(), '3 v3.pdf | 1 v1.pdf,2 v2.pdf', 'the document and its history are as they were');

SELECT * FROM finish();
ROLLBACK;
