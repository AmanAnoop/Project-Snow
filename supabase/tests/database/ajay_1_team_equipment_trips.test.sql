-- Team equipment and trips use the shared permissions (migration 286).
-- Run with: supabase test db
-- People: 1 captain, 2 equipment manager, 3 travel coordinator, 4 coach, 5 treasurer,
-- 6 player, 7 suspended captain, 8 another team's owner, 9 player with a roster
-- seat (edit_roster), 10 player with a travel seat (manage_travel).
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2380000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p238-' || g || '@test.local' FROM generate_series(1, 10) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a238aaaa-0000-0000-0000-000000000000', 'Rowing', 'club_sports', 'A238ONE1', 'a238-one'),
  ('a238bbbb-0000-0000-0000-000000000000', 'Other team', 'club_sports', 'A238TWO2', 'a238-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a238bbbb-0000-0000-0000-000000000000' ELSE 'a238aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2380000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'captain', 'active'), (2, 'equipment_manager', 'active'), (3, 'travel_coordinator', 'active'), (4, 'coach', 'active'),
  (5, 'treasurer', 'active'), (6, 'player', 'active'), (7, 'captain', 'suspended'), (8, 'owner', 'active'),
  (9, 'player', 'active'), (10, 'player', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2382000-0000-0000-0000-000000000006', 'a238aaaa-0000-0000-0000-000000000000', 'a2380000-0000-0000-0000-000000000006', 'Player', 'p238-6@test.local'),
  ('a2382000-0000-0000-0000-000000000001', 'a238aaaa-0000-0000-0000-000000000000', 'a2380000-0000-0000-0000-000000000001', 'Captain', 'p238-1@test.local');
INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('a2383000-0000-0000-0000-000000000009', 'a238aaaa-0000-0000-0000-000000000000', 'p238_roster', 'Roster seat'),
  ('a2383000-0000-0000-0000-000000000010', 'a238aaaa-0000-0000-0000-000000000000', 'p238_travel', 'Travel seat');
INSERT INTO position_permissions (position_id, permission) VALUES
  ('a2383000-0000-0000-0000-000000000009', 'edit_roster'), ('a2383000-0000-0000-0000-000000000010', 'manage_travel');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a238aaaa-0000-0000-0000-000000000000', 'a2383000-0000-0000-0000-000000000009', 'a2380000-0000-0000-0000-000000000009'),
  ('a238aaaa-0000-0000-0000-000000000000', 'a2383000-0000-0000-0000-000000000010', 'a2380000-0000-0000-0000-000000000010');
INSERT INTO sports_equipment (id, org_id, item_name) VALUES ('a2385000-0000-0000-0000-000000000001', 'a238aaaa-0000-0000-0000-000000000000', 'Oar');
INSERT INTO sports_equipment_assignments (equipment_id, member_id) VALUES ('a2385000-0000-0000-0000-000000000001', 'a2382000-0000-0000-0000-000000000001');
INSERT INTO sports_travel_trips (id, org_id, title, destination, departure_date, return_date) VALUES
  ('a2386000-0000-0000-0000-000000000001', 'a238aaaa-0000-0000-0000-000000000000', 'Regatta', 'Lake', '2027-03-01', '2027-03-02');
INSERT INTO sports_travel_roster (trip_id, member_id) VALUES ('a2386000-0000-0000-0000-000000000001', 'a2382000-0000-0000-0000-000000000001');
INSERT INTO sports_trip_costs (trip_id, category, amount) VALUES ('a2386000-0000-0000-0000-000000000001', 'gas', 40);

CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object(
    'sub', 'a2380000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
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
CREATE TEMP TABLE rules (tbl text, ins text, col text, adds int[], who int[]);
INSERT INTO rules VALUES
  ('sports_equipment', $$INSERT INTO sports_equipment (org_id, item_name) VALUES ('a238aaaa-0000-0000-0000-000000000000', 'Boat')$$, 'item_name', '{1,2}', '{1,2}'),
  ('sports_equipment_assignments', $$INSERT INTO sports_equipment_assignments (equipment_id, member_id) VALUES ('a2385000-0000-0000-0000-000000000001', 'a2382000-0000-0000-0000-000000000006')$$, 'condition', '{1,2}', '{1,2}'),
  ('sports_travel_trips', $$INSERT INTO sports_travel_trips (org_id, title, destination, departure_date, return_date) VALUES ('a238aaaa-0000-0000-0000-000000000000', 'New', 'Sea', '2027-04-01', '2027-04-02')$$, 'title', '{1,3,4,9,10}', '{1,3,10}'),
  ('sports_travel_roster', $$INSERT INTO sports_travel_roster (trip_id, member_id) VALUES ('a2386000-0000-0000-0000-000000000001', 'a2382000-0000-0000-0000-000000000006')$$, 'member_id', '{1,3,10}', '{1,3,10}'),
  ('sports_trip_costs', $$INSERT INTO sports_trip_costs (trip_id, category, amount) VALUES ('a2386000-0000-0000-0000-000000000001', 'food', 10)$$, 'category', '{1,3,10}', '{1,3,10}');
GRANT SELECT ON rules TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, ins), CASE WHEN n = ANY (adds) THEN 'yes' ELSE 'no' END, format('%s: person %s adds', tbl, n)) FROM rules, generate_series(1, 10) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('UPDATE %I SET %I = %I', tbl, col, col)), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('%s: person %s changes', tbl, n)) FROM rules, generate_series(1, 10) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('DELETE FROM %I', tbl)), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('%s: person %s removes', tbl, n)) FROM rules, generate_series(1, 10) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('SELECT 1 FROM %I', tbl)), CASE WHEN n = 8 THEN 'no' ELSE 'yes' END, format('%s: person %s reads', tbl, n)) FROM rules, generate_series(1, 10) n ORDER BY tbl, n;
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, ins), 'no', tbl || ': a signed-out person cannot add') FROM rules;
SELECT is(pg_temp.can(NULL, format('SELECT 1 FROM %I', tbl)), 'no', tbl || ': or read') FROM rules;

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
