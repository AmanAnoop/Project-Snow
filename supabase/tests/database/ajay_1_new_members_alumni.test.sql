-- New member education, big/little, alumni and club goals (migration 295). Run with: supabase test db
-- People: 1 president, 2 secretary, 3 nme chair, 4 alumni chair, 5 recruitment chair, 6 advisor, 7 treasurer, 8 general member, 9 suspended nme chair, 10 another chapter, 11 general member.
-- Person 11 also holds a seat with manage_alumni.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2840000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p284-' || g || '@test.local' FROM generate_series(1, 11) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a284aaaa-0000-0000-0000-000000000000', 'Chapter 284', 'fraternity', 'A284ONE1', 'a284-one'),
  ('a284bbbb-0000-0000-0000-000000000000', 'Other 284', 'fraternity', 'A284TWO2', 'a284-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 10 THEN 'a284bbbb-0000-0000-0000-000000000000' ELSE 'a284aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2840000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'president', 'active'), (2, 'secretary', 'active'), (3, 'nme_chair', 'active'), (4, 'alumni_chair', 'active'), (5, 'recruitment_chair', 'active'), (6, 'advisor', 'active'), (7, 'treasurer', 'active'), (8, 'general_member', 'active'), (9, 'nme_chair', 'suspended'), (10, 'owner', 'active'), (11, 'general_member', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a2842000-0000-0000-0000-' || right(user_id::text, 12))::uuid, org_id, user_id, 'Person', right(user_id::text, 12) || '@p284.test'
FROM org_members WHERE org_id IN ('a284aaaa-0000-0000-0000-000000000000', 'a284bbbb-0000-0000-0000-000000000000');
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a2843000-0000-0000-0000-000000000001', 'a284aaaa-0000-0000-0000-000000000000', 'p284_seat', 'Test seat');
INSERT INTO position_permissions (position_id, permission) VALUES ('a2843000-0000-0000-0000-000000000001', 'manage_alumni');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a284aaaa-0000-0000-0000-000000000000', 'a2843000-0000-0000-0000-000000000001', 'a2840000-0000-0000-0000-000000000011');
INSERT INTO nme_modules (id, org_id, title) VALUES ('a2844000-0000-0000-0000-000000000001', 'a284aaaa-0000-0000-0000-000000000000', 'History'), ('a2844000-0000-0000-0000-000000000002', 'a284aaaa-0000-0000-0000-000000000000', 'Safety');
INSERT INTO nme_progress (org_id, member_id, module_id) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'a2842000-0000-0000-0000-000000000008', 'a2844000-0000-0000-0000-000000000001');
INSERT INTO big_little_matches (org_id, big_id, little_id, status) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'a2842000-0000-0000-0000-000000000001', 'a2842000-0000-0000-0000-000000000008', 'revealed');
INSERT INTO alumni_profiles (org_id, full_name) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'Alum A');
INSERT INTO alumni_campaigns (org_id, title, subject, body) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'Reunion', 'Hi', 'Come');
INSERT INTO club_service_goals (org_id) VALUES ('a284aaaa-0000-0000-0000-000000000000');

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object(
    'sub', 'a2840000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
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
CREATE TEMP TABLE rules (tbl text, ins text, col text, adds int[], changes int[], removes int[]);
INSERT INTO rules VALUES
  ('nme_modules', $i$INSERT INTO nme_modules (org_id, title) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'New')$i$, 'title', '{1,2,3,6}', '{1,2,3,6}', '{1,2,3,6}'),
  ('nme_progress', $i$INSERT INTO nme_progress (org_id, member_id, module_id) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'a2842000-0000-0000-0000-000000000008', 'a2844000-0000-0000-0000-000000000002')$i$, 'completed', '{1,2,3,8}', '{1,2,3,8}', '{1,2,3}'),
  ('big_little_matches', $i$INSERT INTO big_little_matches (org_id, big_id, little_id) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'a2842000-0000-0000-0000-000000000002', 'a2842000-0000-0000-0000-000000000011')$i$, 'status', '{1,2,3,5}', '{1,2,3,5}', '{1,2,3,5}'),
  ('alumni_profiles', $i$INSERT INTO alumni_profiles (org_id, full_name) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'Alum B')$i$, 'full_name', '{1,2,4,11}', '{1,2,4,11}', '{1,2,4,11}'),
  ('alumni_campaigns', $i$INSERT INTO alumni_campaigns (org_id, title, subject, body) VALUES ('a284aaaa-0000-0000-0000-000000000000', 'New', 'Hi', 'Come')$i$, 'title', '{1,4,11}', '{1,4,11}', '{1,4,11}'),
  ('club_service_goals', $i$INSERT INTO club_service_goals (org_id, target_hours) VALUES ('a284aaaa-0000-0000-0000-000000000000', 50) ON CONFLICT (org_id) DO UPDATE SET target_hours = 50$i$, 'target_hours', '{1,2}', '{1,2}', '{1,2}');
GRANT SELECT ON rules TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, ins), CASE WHEN n = ANY (adds) THEN 'yes' ELSE 'no' END, format('%s: person %s adds', tbl, n)) FROM rules, generate_series(1, 11) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('UPDATE %I SET %I = %I', tbl, col, col)), CASE WHEN n = ANY (changes) THEN 'yes' ELSE 'no' END, format('%s: person %s changes', tbl, n)) FROM rules, generate_series(1, 11) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('DELETE FROM %I', tbl)), CASE WHEN n = ANY (removes) THEN 'yes' ELSE 'no' END, format('%s: person %s removes', tbl, n)) FROM rules, generate_series(1, 11) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('SELECT 1 FROM %I', tbl)), CASE WHEN n = 10 THEN 'no' ELSE 'yes' END, format('%s: person %s reads', tbl, n)) FROM rules, generate_series(1, 11) n ORDER BY tbl, n;
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, ins), 'no', tbl || ': a signed-out person cannot add') FROM rules;
SELECT is(pg_temp.can(NULL, format('SELECT 1 FROM %I', tbl)), 'no', tbl || ': or read') FROM rules;

-- ── A match that isn't revealed yet ──────────────────────────
-- Person 11 now also holds a new member education seat.
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a2843000-0000-0000-0000-000000000002', 'a284aaaa-0000-0000-0000-000000000000', 'p284_nme', 'Test educator seat');
INSERT INTO position_permissions (position_id, permission) VALUES ('a2843000-0000-0000-0000-000000000002', 'manage_nme');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a284aaaa-0000-0000-0000-000000000000', 'a2843000-0000-0000-0000-000000000002', 'a2840000-0000-0000-0000-000000000011');
INSERT INTO big_little_matches (org_id, big_id, little_id, status) VALUES
  ('a284aaaa-0000-0000-0000-000000000000', 'a2842000-0000-0000-0000-000000000002', 'a2842000-0000-0000-0000-000000000011', 'suggested');
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, $$SELECT 1 FROM big_little_matches WHERE status = 'suggested'$$), CASE WHEN n IN (8, 9, 10) THEN 'no' ELSE 'yes' END,
  format('unrevealed match: person %s sees it', n)) FROM generate_series(1, 11) n;
SELECT is(pg_temp.can(n, $$UPDATE big_little_matches SET status = 'confirmed' WHERE status = 'suggested'$$), CASE WHEN n IN (1, 2, 3, 5, 11) THEN 'yes' ELSE 'no' END,
  format('unrevealed match: person %s confirms it', n)) FROM generate_series(1, 11) n;
SELECT is(pg_temp.can(8, $$SELECT 1 FROM big_little_matches WHERE status = 'revealed'$$), 'yes', 'a member still sees a revealed match');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
