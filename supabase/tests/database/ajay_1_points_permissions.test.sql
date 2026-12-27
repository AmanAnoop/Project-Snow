-- Points by permission (migration 311). Run with: supabase test db
-- Opportunities and requests already ask for manage_points, so the treasurer and the advisor don't keep those; nothing changes there.
-- Everyone keeps what they had: 1 president, 2 treasurer, 3 advisor, 4 coach, 5 general member, 6 suspended president, 7 removed member, 8 another chapter's owner.
-- New: 9 is a general member with a points seat, 10 the same with a seat that ended.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3110000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p311-' || g || '@test.local' FROM generate_series(1, 10) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a311aaaa-0000-0000-0000-000000000000', 'Chapter 311', 'fraternity', 'A311ONE1', 'a311-one'), ('a311bbbb-0000-0000-0000-000000000000', 'Other 311', 'fraternity', 'A311TWO2', 'a311-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a311bbbb-0000-0000-0000-000000000000' ELSE 'a311aaaa-0000-0000-0000-000000000000' END::uuid, ('a3110000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'president', 'active'), (2, 'treasurer', 'active'), (3, 'advisor', 'active'), (4, 'coach', 'active'), (5, 'general_member', 'active'), (6, 'president', 'suspended'), (7, 'general_member', 'removed'), (8, 'owner', 'active'),
  (9, 'general_member', 'active'), (10, 'general_member', 'active')) AS p(n, role, status);
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a3113000-0000-0000-0000-000000000001', 'a311aaaa-0000-0000-0000-000000000000', 'p311_points', 'Points seat');
INSERT INTO position_permissions (position_id, permission) VALUES ('a3113000-0000-0000-0000-000000000001', 'manage_points');
INSERT INTO org_position_holders (org_id, position_id, user_id, starts_on, ends_on) VALUES
  ('a311aaaa-0000-0000-0000-000000000000', 'a3113000-0000-0000-0000-000000000001', 'a3110000-0000-0000-0000-000000000009', NULL, NULL),
  ('a311aaaa-0000-0000-0000-000000000000', 'a3113000-0000-0000-0000-000000000001', 'a3110000-0000-0000-0000-000000000010', org_today('a311aaaa-0000-0000-0000-000000000000') - 30, org_today('a311aaaa-0000-0000-0000-000000000000'));
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a3112000-0000-0000-0000-000000000001', 'a311aaaa-0000-0000-0000-000000000000', 'Pat', 'pat@p311.test'), ('a3112000-0000-0000-0000-000000000002', 'a311bbbb-0000-0000-0000-000000000000', 'Lee', 'lee@p311.test');

CREATE TEMP TABLE rules (tbl text, ins text, col text, reads int[]);
INSERT INTO rules VALUES
  ('member_point_entries', $i$INSERT INTO member_point_entries (org_id, member_id, points) VALUES ('a311aaaa-0000-0000-0000-000000000000', 'a3112000-0000-0000-0000-000000000001', 5)$i$, 'reason', NULL),
  ('attendance_point_rules', $i$INSERT INTO attendance_point_rules (org_id, event_type, points) VALUES ('a311aaaa-0000-0000-0000-000000000000', 'mixer', 2)$i$, 'label', '{1,2,3,4,9}'),
  ('point_opportunities', $i$INSERT INTO point_opportunities (org_id, name, points) VALUES ('a311aaaa-0000-0000-0000-000000000000', 'Set up', 2)$i$, 'name', NULL),
  ('point_requests', $i$INSERT INTO point_requests (org_id, member_id, points_requested, reason) VALUES ('a311aaaa-0000-0000-0000-000000000000', 'a3112000-0000-0000-0000-000000000001', 3, 'Chairs')$i$, 'category', '{1,4,9}');
DO $$ DECLARE r record; BEGIN FOR r IN SELECT ins FROM rules LOOP EXECUTE r.ins; END LOOP; END; $$;

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3110000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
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
GRANT SELECT ON rules TO authenticated, anon;
CREATE TEMP TABLE keepers AS SELECT tbl AS of_tbl, CASE WHEN tbl LIKE 'point\_%' THEN ARRAY[1, 4, 9] ELSE ARRAY[1, 2, 3, 4, 9] END AS who FROM rules;
GRANT SELECT ON keepers TO authenticated;

SET LOCAL ROLE authenticated;
-- Adding. A rule and an opportunity need a new name, so the first one is changed in the statement.
SELECT is(pg_temp.can(n, replace(ins, '''mixer''', '''formal''')), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('%s: person %s adds', tbl, n)) FROM rules JOIN keepers ON of_tbl = tbl, generate_series(1, 10) n WHERE tbl <> 'point_requests' ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('UPDATE %I SET %I = %L', tbl, col, 'x')), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('%s: person %s changes', tbl, n)) FROM rules JOIN keepers ON of_tbl = tbl, generate_series(1, 10) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('DELETE FROM %I', tbl)), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('%s: person %s removes', tbl, n)) FROM rules JOIN keepers ON of_tbl = tbl, generate_series(1, 10) n WHERE tbl <> 'point_requests' ORDER BY tbl, n;
SELECT is(pg_temp.can(n, 'DELETE FROM point_requests'), 'no', format('point_requests: person %s removes none, as before', n)) FROM generate_series(1, 10) n;
SELECT is(pg_temp.can(n, format('SELECT 1 FROM %I', tbl)), CASE WHEN n = ANY (reads) THEN 'yes' ELSE 'no' END, format('%s: person %s reads', tbl, n)) FROM rules, generate_series(1, 10) n WHERE reads IS NOT NULL ORDER BY tbl, n;
SELECT is(pg_temp.can(9, $$INSERT INTO member_point_entries (org_id, member_id, points) VALUES ('a311aaaa-0000-0000-0000-000000000000', 'a3112000-0000-0000-0000-000000000002', 5)$$), 'no', 'a points seat can''t award another chapter''s member');
SELECT is(pg_temp.can(9, $$SELECT 1 FROM (SELECT decide_point_request(org_id, id, true) FROM point_requests) x$$), 'yes', 'and can decide a request');
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, ins), 'no', tbl || ': a signed-out person cannot add') FROM rules;
SELECT is(pg_temp.can(NULL, format('SELECT 1 FROM %I', tbl)), 'no', tbl || ': or read') FROM rules;

-- ── Every role, and every rule ───────────────────────────────
RESET ROLE;
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE org_members SET role = p_role WHERE org_id = 'a311aaaa-0000-0000-0000-000000000000' AND user_id = 'a3110000-0000-0000-0000-000000000005';
  PERFORM set_config('request.jwt.claims', '{"sub":"a3110000-0000-0000-0000-000000000005","role":"authenticated"}', true);
  RETURN format('%s %s', is_org_officer('a311aaaa-0000-0000-0000-000000000000'), has_permission('a311aaaa-0000-0000-0000-000000000000', 'keep_point_records'));
END;
$$;
SELECT matches(pg_temp.as_role(role), '^(t t|f f)$', role || ' has it exactly when they were let in before') FROM (SELECT DISTINCT role FROM role_permissions) r;
SELECT set_config('request.jwt.claims', '{}', true);
SELECT is((SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'is_org_officer\(' AND tablename IN (SELECT tbl FROM rules)), 0::bigint, 'no rule on these tables uses the broad check');
SELECT is((SELECT delegable FROM permissions WHERE key = 'keep_point_records'), false, 'the new permission can''t be put on a seat');

SELECT * FROM finish();
ROLLBACK;
