-- Trip drivers, riders and study hour goals use the shared permissions (migration 294).
-- Run with: supabase test db
-- People: 1 secretary, 2 travel coordinator, 3 treasurer, 4 advisor, 5 member,
-- 6 member with a study hours seat, 7 suspended secretary, 8 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2910000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p291-' || g || '@test.local' FROM generate_series(1, 8) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a291aaaa-0000-0000-0000-000000000000', 'Trip chapter', 'fraternity', 'A291ONE1', 'a291-one'),
  ('a291bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A291TWO2', 'a291-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a291bbbb-0000-0000-0000-000000000000' ELSE 'a291aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2910000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'secretary', 'active'), (2, 'travel_coordinator', 'active'), (3, 'treasurer', 'active'), (4, 'advisor', 'active'),
  (5, 'general_member', 'active'), (6, 'general_member', 'active'), (7, 'secretary', 'suspended'), (8, 'owner', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a2912000-0000-0000-0000-' || right(user_id::text, 12))::uuid, org_id, user_id, 'Person', right(user_id::text, 12) || '@p291.test'
FROM org_members WHERE org_id IN ('a291aaaa-0000-0000-0000-000000000000', 'a291bbbb-0000-0000-0000-000000000000');
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a2913000-0000-0000-0000-000000000001', 'a291aaaa-0000-0000-0000-000000000000', 'p291_seat', 'Test study seat');
INSERT INTO position_permissions (position_id, permission) VALUES ('a2913000-0000-0000-0000-000000000001', 'manage_study_hours');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a291aaaa-0000-0000-0000-000000000000', 'a2913000-0000-0000-0000-000000000001', 'a2910000-0000-0000-0000-000000000006');
INSERT INTO greek_travel_trips (id, org_id, name, start_date, end_date) VALUES ('a2914000-0000-0000-0000-000000000001', 'a291aaaa-0000-0000-0000-000000000000', 'Formal', '2027-03-01', '2027-03-02');
INSERT INTO greek_trip_drivers (id, org_id, trip_id, member_id) VALUES ('a2915000-0000-0000-0000-000000000001', 'a291aaaa-0000-0000-0000-000000000000', 'a2914000-0000-0000-0000-000000000001', 'a2912000-0000-0000-0000-000000000001');
INSERT INTO greek_trip_riders (org_id, trip_id, driver_id, member_id) VALUES ('a291aaaa-0000-0000-0000-000000000000', 'a2914000-0000-0000-0000-000000000001', 'a2915000-0000-0000-0000-000000000001', 'a2912000-0000-0000-0000-000000000005');
INSERT INTO study_hours_goal_overrides (org_id, member_id, weekly_goal) VALUES ('a291aaaa-0000-0000-0000-000000000000', 'a2912000-0000-0000-0000-000000000005', 4);

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object(
    'sub', 'a2910000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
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
CREATE TEMP TABLE rules (tbl text, ins text, col text, who int[], reads int[]);
INSERT INTO rules VALUES
  ('greek_trip_drivers', $i$INSERT INTO greek_trip_drivers (org_id, trip_id, member_id) VALUES ('a291aaaa-0000-0000-0000-000000000000', 'a2914000-0000-0000-0000-000000000001', 'a2912000-0000-0000-0000-000000000002')$i$, 'seats', '{1,2}', '{1,2,3,4,5,6,7}'),
  ('greek_trip_riders', $i$INSERT INTO greek_trip_riders (org_id, trip_id, driver_id, member_id) VALUES ('a291aaaa-0000-0000-0000-000000000000', 'a2914000-0000-0000-0000-000000000001', 'a2915000-0000-0000-0000-000000000001', 'a2912000-0000-0000-0000-000000000006')$i$, 'driver_id', '{1,2}', '{1,2,3,4,5,6,7}'),
  ('study_hours_goal_overrides', $i$INSERT INTO study_hours_goal_overrides (org_id, member_id, weekly_goal) VALUES ('a291aaaa-0000-0000-0000-000000000000', 'a2912000-0000-0000-0000-000000000004', 6)$i$, 'weekly_goal', '{1,6}', '{1,2,3,4,5,6}');
GRANT SELECT ON rules TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, ins), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('%s: person %s adds', tbl, n)) FROM rules, generate_series(1, 8) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('UPDATE %I SET %I = %I', tbl, col, col)), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('%s: person %s changes', tbl, n)) FROM rules, generate_series(1, 8) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('DELETE FROM %I', tbl)), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('%s: person %s removes', tbl, n)) FROM rules, generate_series(1, 8) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('SELECT 1 FROM %I', tbl)), CASE WHEN n = ANY (reads) THEN 'yes' ELSE 'no' END, format('%s: person %s reads', tbl, n)) FROM rules, generate_series(1, 8) n ORDER BY tbl, n;
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, ins), 'no', tbl || ': a signed-out person cannot add') FROM rules;
SELECT is(pg_temp.can(NULL, format('SELECT 1 FROM %I', tbl)), 'no', tbl || ': or read') FROM rules;

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
