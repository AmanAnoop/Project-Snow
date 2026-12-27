-- Documents, photos, form answers, the roster and the audit log by permission (migration 312). Run with: supabase test db
-- Everyone keeps what they had: 1 president, 2 treasurer, 3 advisor, 4 coach, 5 general member, 6 suspended president, 7 removed member, 8 another chapter's owner.
-- New: general members with a seat, 9 documents, 10 photos, 11 forms, 12 roster.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3120000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p312-' || g || '@test.local' FROM generate_series(1, 13) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a312aaaa-0000-0000-0000-000000000000', 'Chapter 312', 'fraternity', 'A312ONE1', 'a312-one'), ('a312bbbb-0000-0000-0000-000000000000', 'Other 312', 'fraternity', 'A312TWO2', 'a312-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a312bbbb-0000-0000-0000-000000000000' ELSE 'a312aaaa-0000-0000-0000-000000000000' END::uuid, ('a3120000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'president', 'active'), (2, 'treasurer', 'active'), (3, 'advisor', 'active'), (4, 'coach', 'active'), (5, 'general_member', 'active'), (6, 'president', 'suspended'), (7, 'general_member', 'removed'), (8, 'owner', 'active'),
  (9, 'general_member', 'active'), (10, 'general_member', 'active'), (11, 'general_member', 'active'), (12, 'general_member', 'active'), (13, 'general_member', 'active')) AS p(n, role, status);
CREATE TEMP TABLE seat (n int, permission text);
INSERT INTO seat VALUES (9, 'manage_documents'), (10, 'approve_photos'), (11, 'manage_forms'), (12, 'edit_roster');
INSERT INTO org_positions (id, org_id, key, title) SELECT ('a3123000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'a312aaaa-0000-0000-0000-000000000000', 'p312_' || n, permission FROM seat;
INSERT INTO position_permissions (position_id, permission) SELECT ('a3123000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, permission FROM seat;
INSERT INTO org_position_holders (org_id, position_id, user_id) SELECT 'a312aaaa-0000-0000-0000-000000000000', ('a3123000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, ('a3120000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid FROM seat;
-- Everything below belongs to person 13, so nobody passes as its owner.
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES ('a3122000-0000-0000-0000-000000000013', 'a312aaaa-0000-0000-0000-000000000000', 'a3120000-0000-0000-0000-000000000013', 'Owner', 'owner@p312.test');
INSERT INTO documents (id, org_id, title, storage_path, url, uploaded_by, is_private) VALUES ('a3124000-0000-0000-0000-000000000001', 'a312aaaa-0000-0000-0000-000000000000', 'Private', 'a312aaaa-0000-0000-0000-000000000000/p.pdf', '', 'a3120000-0000-0000-0000-000000000013', true);
INSERT INTO photo_albums (id, org_id, title) VALUES ('a3124000-0000-0000-0000-000000000002', 'a312aaaa-0000-0000-0000-000000000000', 'Fall');
INSERT INTO photos (id, org_id, storage_path, url, uploaded_by, status) VALUES ('a3124000-0000-0000-0000-000000000003', 'a312aaaa-0000-0000-0000-000000000000', 'a312aaaa-0000-0000-0000-000000000000/p.jpg', '', 'a3120000-0000-0000-0000-000000000013', 'pending');
INSERT INTO photo_comments (photo_id, org_id, author_id, body) VALUES ('a3124000-0000-0000-0000-000000000003', 'a312aaaa-0000-0000-0000-000000000000', 'a3120000-0000-0000-0000-000000000013', 'Nice');
INSERT INTO forms (id, org_id, title, type) VALUES ('a3124000-0000-0000-0000-000000000004', 'a312aaaa-0000-0000-0000-000000000000', 'Waiver', 'custom');
INSERT INTO form_responses (form_id, member_id) VALUES ('a3124000-0000-0000-0000-000000000004', 'a3122000-0000-0000-0000-000000000013');
INSERT INTO audit_logs (org_id, actor_id, action) VALUES ('a312aaaa-0000-0000-0000-000000000000', 'a3120000-0000-0000-0000-000000000013', 'p312_test');

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3120000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  BEGIN
    EXECUTE s;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN v_rows > 0 THEN 'yes' ELSE 'no' END;
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM;
    WHEN insufficient_privilege THEN RETURN 'no';
  END;
END;
$$;
-- What each person may do. Persons 1 to 4 always, as before; "seat" is the one that joins them.
CREATE TEMP TABLE acts (what text, s text, seat int);
INSERT INTO acts VALUES
  ('reads a private document', $s$SELECT 1 FROM documents WHERE is_private$s$, 9),
  ('changes a document', $s$UPDATE documents SET title = 'x'$s$, 9),
  ('removes a document', $s$DELETE FROM documents$s$, 9),
  ('adds a folder', $s$INSERT INTO document_folders (org_id, name) VALUES ('a312aaaa-0000-0000-0000-000000000000', 'x')$s$, 9),
  ('sees a photo waiting for approval', $s$SELECT 1 FROM photos$s$, 10),
  ('approves a photo', $s$UPDATE photos SET status = 'approved'$s$, 10),
  ('changes an album', $s$UPDATE photo_albums SET title = 'x'$s$, 10),
  ('removes an album', $s$DELETE FROM photo_albums$s$, 10),
  ('removes someone''s photo comment', $s$DELETE FROM photo_comments$s$, 10),
  ('reads form answers', $s$SELECT 1 FROM form_responses$s$, 11),
  ('changes someone''s roster entry', $s$UPDATE member_profiles SET full_name = 'x'$s$, NULL),
  ('adds a roster entry', $s$INSERT INTO member_profiles (org_id, full_name, email) VALUES ('a312aaaa-0000-0000-0000-000000000000', 'x', 'x@p312.test')$s$, NULL),
  ('removes a roster entry', $s$DELETE FROM member_profiles$s$, NULL),
  ('reads the audit log', $s$SELECT 1 FROM audit_logs WHERE action = 'p312_test'$s$, NULL);
GRANT SELECT ON acts TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, s), CASE WHEN n <= 4 OR n = seat THEN 'yes' ELSE 'no' END, format('person %s %s', n, what)) FROM acts, generate_series(1, 12) n ORDER BY what, n;
-- What was always theirs.
SELECT is(pg_temp.can(13, s), 'yes', 'person 13 ' || what || ': their own') FROM (VALUES ('sees a photo', 'SELECT 1 FROM photos'), ('removes a comment', 'DELETE FROM photo_comments'), ('reads an answer', 'SELECT 1 FROM form_responses'),
  ('changes a roster entry', $s$UPDATE member_profiles SET full_name = 'x' WHERE user_id = 'a3120000-0000-0000-0000-000000000013'$s$)) AS v(what, s);
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, s), 'no', 'a signed-out person never ' || what) FROM acts;

-- ── Every role, and every rule ───────────────────────────────
RESET ROLE;
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE org_members SET role = p_role WHERE org_id = 'a312aaaa-0000-0000-0000-000000000000' AND user_id = 'a3120000-0000-0000-0000-000000000005';
  PERFORM set_config('request.jwt.claims', '{"sub":"a3120000-0000-0000-0000-000000000005","role":"authenticated"}', true);
  RETURN format('%s %s', is_org_officer('a312aaaa-0000-0000-0000-000000000000'), has_permission('a312aaaa-0000-0000-0000-000000000000', 'keep_member_records'));
END;
$$;
SELECT matches(pg_temp.as_role(role), '^(t t|f f)$', role || ' has it exactly when they were let in before') FROM (SELECT DISTINCT role FROM role_permissions) r;
SELECT pg_temp.as_role('general_member');
SELECT set_config('request.jwt.claims', '{}', true);
SELECT is((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'is_org_officer\('
  AND tablename IN ('documents', 'document_folders', 'photos', 'photo_albums', 'photo_comments', 'form_responses', 'member_profiles', 'audit_logs')), 0::bigint, 'no rule on these tables uses the broad check');
SELECT is((SELECT delegable FROM permissions WHERE key = 'keep_member_records'), false, 'the new permission can''t be put on a seat');

-- For whoever reviews this: how long a member's read of 500 roster entries takes, with the earlier check and with this one.
INSERT INTO member_profiles (org_id, full_name, email) SELECT 'a312aaaa-0000-0000-0000-000000000000', 'Many ' || g, 'many-' || g || '@p312.test' FROM generate_series(1, 500) g;
CREATE FUNCTION pg_temp.time_roster() RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_start timestamptz; v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a3120000-0000-0000-0000-000000000005","role":"authenticated"}', true);
  v_start := clock_timestamp();
  EXECUTE 'SELECT count(full_name) FROM member_profiles' INTO v_rows;
  RETURN round(extract(epoch FROM clock_timestamp() - v_start) * 1000);
END;
$$;
CREATE TEMP TABLE timing (which text, ms int);
GRANT ALL ON timing TO authenticated;
SET LOCAL ROLE authenticated;
INSERT INTO timing SELECT 'now', pg_temp.time_roster();
RESET ROLE;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT policyname, regexp_replace(qual, '\(org_id IN \( SELECT (public\.)?my_orgs_with\([^)]*\]\) AS my_orgs_with\)\)', 'public.is_org_officer(org_id)', 'g') AS q
    FROM pg_policies WHERE schemaname = 'public' AND tablename = 'member_profiles' AND qual ~ 'my_orgs_with' LOOP
    EXECUTE format('ALTER POLICY %I ON public.member_profiles USING (%s)', r.policyname, r.q);
  END LOOP;
END; $$;
SET LOCAL ROLE authenticated;
INSERT INTO timing SELECT 'before', pg_temp.time_roster();
RESET ROLE;
SELECT diag(format('A member reads 500 roster entries: %s ms with the earlier check, %s ms now', (SELECT ms FROM timing WHERE which = 'before'), (SELECT ms FROM timing WHERE which = 'now')));

-- The same for a recruitment chair and 500 recruits, whose rules came with 299.
INSERT INTO pnm_leads (org_id, full_name) SELECT 'a312aaaa-0000-0000-0000-000000000000', 'Recruit ' || g FROM generate_series(1, 500) g;
CREATE FUNCTION pg_temp.time_recruits() RETURNS int LANGUAGE plpgsql AS $$
DECLARE v_start timestamptz; v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a3120000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  v_start := clock_timestamp();
  EXECUTE 'SELECT count(full_name) FROM pnm_leads' INTO v_rows;
  RETURN round(extract(epoch FROM clock_timestamp() - v_start) * 1000);
END;
$$;
SET LOCAL ROLE authenticated;
SELECT diag(format('A president reads 500 recruits: %s ms', pg_temp.time_recruits()));
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
