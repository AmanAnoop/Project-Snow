-- The last rules that asked for any officer (migration 371). Run with: supabase test db
-- 1 treasurer, 2 general member, 3 suspended treasurer, 4 removed treasurer, 5 another chapter's treasurer,
-- 6 invited treasurer, 7 a member whose role changes, 8 the member who asked for money back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();
INSERT INTO auth.users (id, email) SELECT ('a3710000-0000-0000-0000-00000000000' || g)::uuid, 'p371-' || g || '@test.local' FROM generate_series(1, 8) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a371aaaa-0000-0000-0000-000000000000', 'Chapter 371', 'fraternity', 'A371ONE1', 'a371-one'), ('a371bbbb-0000-0000-0000-000000000000', 'Other 371', 'fraternity', 'A371TWO2', 'a371-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 5 THEN 'a371bbbb-0000-0000-0000-000000000000' ELSE 'a371aaaa-0000-0000-0000-000000000000' END::uuid, ('a3710000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'treasurer', 'active'), (2, 'general_member', 'active'), (3, 'treasurer', 'suspended'), (4, 'treasurer', 'removed'), (5, 'treasurer', 'active'), (6, 'treasurer', 'pending_invite'), (7, 'general_member', 'active'), (8, 'general_member', 'active')) AS p(n, role, status);
INSERT INTO alumni_profiles (id, org_id, full_name) VALUES ('a3711000-0000-0000-0000-000000000001', 'a371aaaa-0000-0000-0000-000000000000', 'Old Member');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES ('a3715000-0000-0000-0000-000000000001', 'a371aaaa-0000-0000-0000-000000000000', 'Big', 'big@p371.test'), ('a3715000-0000-0000-0000-000000000002', 'a371aaaa-0000-0000-0000-000000000000', 'Little', 'little@p371.test');
INSERT INTO big_little_matches (org_id, big_id, little_id, status) VALUES ('a371aaaa-0000-0000-0000-000000000000', 'a3715000-0000-0000-0000-000000000001', 'a3715000-0000-0000-0000-000000000002', 'confirmed');
INSERT INTO nme_modules (id, org_id, title) VALUES ('a3712000-0000-0000-0000-000000000001', 'a371aaaa-0000-0000-0000-000000000000', 'History');
INSERT INTO housing_rooms (id, org_id, room_number, capacity) VALUES ('a3713000-0000-0000-0000-000000000001', 'a371aaaa-0000-0000-0000-000000000000', '1', 2);
INSERT INTO reimbursements (id, org_id, submitted_by, amount, category, description, status, receipt_url) VALUES
  ('a3714000-0000-0000-0000-000000000001', 'a371aaaa-0000-0000-0000-000000000000', 'a3710000-0000-0000-0000-000000000008', 20, 'other', 'Ice', 'submitted', 'r.jpg');

-- Runs s as person n (0 is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3710000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE s;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN v_rows > 0 THEN 'yes' ELSE 'no' END;
  EXCEPTION WHEN SQLSTATE 'P0099' THEN s := SQLERRM; WHEN insufficient_privilege THEN s := 'no';
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN s;
END;
$$;
SELECT is(pg_temp.can(n, s), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('person %s %s', n, what))
FROM (VALUES
  -- Changing these went to the matching chairs in 295. This must not open them again.
  ('changes an alumni record', $s$UPDATE alumni_profiles SET full_name = 'x' WHERE org_id = 'a371aaaa-0000-0000-0000-000000000000'$s$, '{}'::int[]),
  ('changes a lesson', $s$UPDATE nme_modules SET title = 'x' WHERE org_id = 'a371aaaa-0000-0000-0000-000000000000'$s$, '{}'),
  ('sees a match that isn''t revealed', $s$SELECT 1 FROM big_little_matches WHERE org_id = 'a371aaaa-0000-0000-0000-000000000000'$s$, ARRAY[1]),
  ('reads a request for money back', $s$SELECT 1 FROM reimbursements WHERE org_id = 'a371aaaa-0000-0000-0000-000000000000'$s$, ARRAY[1, 8])
) AS a(what, s, who), generate_series(0, 8) n ORDER BY what, n;

-- ── Every role keeps exactly what it had ─────────────────────
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE org_members SET role = p_role WHERE org_id = 'a371aaaa-0000-0000-0000-000000000000' AND user_id = 'a3710000-0000-0000-0000-000000000007';
  PERFORM set_config('request.jwt.claims', '{"sub":"a3710000-0000-0000-0000-000000000007","role":"authenticated"}', true);
  RETURN format('%s %s', is_org_officer('a371aaaa-0000-0000-0000-000000000000'), has_permission('a371aaaa-0000-0000-0000-000000000000', 'keep_chapter_records'));
END;
$$;
SELECT matches(pg_temp.as_role(role), '^(t t|f f)$', role || ' has it exactly when they were let in before') FROM (SELECT DISTINCT role FROM role_permissions) r;
SELECT set_config('request.jwt.claims', '', true);
SELECT is((SELECT delegable FROM permissions WHERE key = 'keep_chapter_records'), false, 'it can''t be put on a seat');

-- ── What is left on the broad check, on purpose ──────────────
SELECT is((SELECT string_agg(schemaname || '.' || tablename || '.' || policyname, ', ' ORDER BY 1) FROM pg_policies WHERE coalesce(qual, '') || coalesce(with_check, '') ~ 'is_org_officer\('), 'storage.objects.repair_photos_delete', 'only the rule for removing a repair photo');
SELECT diag('Rules that ask for keep_chapter_records: ' || string_agg(tablename || ' ' || cmd, ', ' ORDER BY tablename, cmd)) FROM pg_policies WHERE coalesce(qual, '') || coalesce(with_check, '') ~ 'keep_chapter_records';
SELECT diag('Functions that ask is_org_officer: ' || string_agg(p.proname, ', ' ORDER BY p.proname)) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosrc ~ 'is_org_officer\(';
SELECT * FROM finish();
ROLLBACK;
