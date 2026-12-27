-- A document's history: everyone who reads the document reads it, and the people who manage documents write it (migration 326). Run with: supabase test db
-- People: 1 secretary, 2 member with a documents seat, 3 member, 4 suspended secretary, 5 another chapter's owner. 0 is signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3260000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p326-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a326aaaa-0000-0000-0000-000000000000', 'History chapter', 'fraternity', 'A326ONE1', 'a326-one'),
  ('a326bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A326TWO2', 'a326-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a326aaaa-0000-0000-0000-000000000000', 'a3260000-0000-0000-0000-000000000001', 'secretary', 'active'),
  ('a326aaaa-0000-0000-0000-000000000000', 'a3260000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a326aaaa-0000-0000-0000-000000000000', 'a3260000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a326aaaa-0000-0000-0000-000000000000', 'a3260000-0000-0000-0000-000000000004', 'secretary', 'suspended'),
  ('a326bbbb-0000-0000-0000-000000000000', 'a3260000-0000-0000-0000-000000000005', 'owner', 'active');
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a3261000-0000-0000-0000-000000000001', 'a326aaaa-0000-0000-0000-000000000000', 'p326_files', 'Files');
INSERT INTO position_permissions (position_id, permission) VALUES ('a3261000-0000-0000-0000-000000000001', 'manage_documents');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES ('a326aaaa-0000-0000-0000-000000000000', 'a3261000-0000-0000-0000-000000000001', 'a3260000-0000-0000-0000-000000000002');
INSERT INTO documents (id, org_id, title, storage_path, url, is_private) VALUES
  ('a3262000-0000-0000-0000-000000000001', 'a326aaaa-0000-0000-0000-000000000000', 'Open', 'a326aaaa-0000-0000-0000-000000000000/o2.pdf', 'u', false),
  ('a3262000-0000-0000-0000-000000000002', 'a326aaaa-0000-0000-0000-000000000000', 'Private', 'a326aaaa-0000-0000-0000-000000000000/p2.pdf', 'u', true);
INSERT INTO document_versions (document_id, version, storage_path, url) VALUES
  ('a3262000-0000-0000-0000-000000000001', 1, 'a326aaaa-0000-0000-0000-000000000000/o1.pdf', 'u'),
  ('a3262000-0000-0000-0000-000000000002', 1, 'a326aaaa-0000-0000-0000-000000000000/p1.pdf', 'u');

-- How many rows person n's statement returned or changed, or the refusal's code. Changes are undone.
CREATE FUNCTION pg_temp.can(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3260000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'ZZ999', DETAIL = v_rows::text;
  EXCEPTION WHEN SQLSTATE 'ZZ999' THEN GET STACKED DIAGNOSTICS v = PG_EXCEPTION_DETAIL; WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  RETURN v;
END;
$$;
CREATE TEMP TABLE act (what text, stmt text, expected text[]);
INSERT INTO act VALUES
  ('reads the history', $s$SELECT 1 FROM document_versions WHERE document_id::text LIKE 'a326%'$s$, ARRAY['0', '2', '2', '1', '0', '0']),
  ('adds a version', $s$INSERT INTO document_versions (document_id, version, storage_path, url) VALUES ('a3262000-0000-0000-0000-000000000001', 9, 'x', 'x')$s$, ARRAY['42501', '1', '1', '42501', '42501', '42501']),
  ('changes one', $s$UPDATE document_versions SET storage_path = 'x' WHERE document_id::text LIKE 'a326%'$s$, ARRAY['0', '2', '2', '0', '0', '0']),
  ('removes one', $s$DELETE FROM document_versions WHERE document_id::text LIKE 'a326%'$s$, ARRAY['0', '2', '2', '0', '0', '0']);
SELECT is(pg_temp.can(n, stmt), expected[n + 1], (ARRAY['someone signed out', 'a secretary', 'a member with a documents seat', 'a member', 'a suspended secretary', 'another chapter''s owner'])[n + 1] || ' ' || what || ': ' || expected[n + 1])
FROM act, generate_series(0, 5) AS n ORDER BY what, n;

SELECT * FROM finish();
ROLLBACK;
