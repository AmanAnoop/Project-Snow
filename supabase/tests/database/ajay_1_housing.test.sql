-- Rooms, assignments and house contacts need manage_housing (migration 283). Run with: supabase test db
-- People: 1 president, 2 treasurer, 3 general member, 4 social chair, 5 general member, 6 suspended president, 7 another chapter, 8 advisor.
-- Person 3 also holds a seat with manage_housing.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2830000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p283-' || g || '@test.local' FROM generate_series(1, 8) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a283aaaa-0000-0000-0000-000000000000', 'Chapter 283', 'fraternity', 'A283ONE1', 'a283-one'),
  ('a283bbbb-0000-0000-0000-000000000000', 'Other 283', 'fraternity', 'A283TWO2', 'a283-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 7 THEN 'a283bbbb-0000-0000-0000-000000000000' ELSE 'a283aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2830000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'president', 'active'), (2, 'treasurer', 'active'), (3, 'general_member', 'active'), (4, 'social_chair', 'active'), (5, 'general_member', 'active'), (6, 'president', 'suspended'), (7, 'owner', 'active'), (8, 'advisor', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a2832000-0000-0000-0000-' || right(user_id::text, 12))::uuid, org_id, user_id, 'Person', right(user_id::text, 12) || '@p283.test'
FROM org_members WHERE org_id IN ('a283aaaa-0000-0000-0000-000000000000', 'a283bbbb-0000-0000-0000-000000000000');
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a2833000-0000-0000-0000-000000000001', 'a283aaaa-0000-0000-0000-000000000000', 'p283_seat', 'Test seat');
INSERT INTO position_permissions (position_id, permission) VALUES ('a2833000-0000-0000-0000-000000000001', 'manage_housing');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a283aaaa-0000-0000-0000-000000000000', 'a2833000-0000-0000-0000-000000000001', 'a2830000-0000-0000-0000-000000000003');
INSERT INTO housing_rooms (id, org_id, room_number) VALUES
  ('a2834000-0000-0000-0000-000000000001', 'a283aaaa-0000-0000-0000-000000000000', '1'), ('a2834000-0000-0000-0000-000000000002', 'a283aaaa-0000-0000-0000-000000000000', '2');
INSERT INTO housing_assignments (room_id, member_id, move_in) VALUES ('a2834000-0000-0000-0000-000000000001', 'a2832000-0000-0000-0000-000000000005', '2027-01-10');
INSERT INTO housing_contacts (org_id, name) VALUES ('a283aaaa-0000-0000-0000-000000000000', 'Plumber');

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object(
    'sub', 'a2830000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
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
  ('housing_rooms', $i$INSERT INTO housing_rooms (org_id, room_number) VALUES ('a283aaaa-0000-0000-0000-000000000000', '3')$i$, 'room_number', '{1,2,3}', '{1,2,3}', '{1,2,3}'),
  ('housing_assignments', $i$INSERT INTO housing_assignments (room_id, member_id, move_in) VALUES ('a2834000-0000-0000-0000-000000000002', 'a2832000-0000-0000-0000-000000000004', '2027-01-10')$i$, 'move_in', '{1,2,3}', '{1,2,3}', '{1,2,3}'),
  ('housing_contacts', $i$INSERT INTO housing_contacts (org_id, name) VALUES ('a283aaaa-0000-0000-0000-000000000000', 'Electrician')$i$, 'name', '{1,2,3}', '{1,2,3}', '{1,2,3}');
GRANT SELECT ON rules TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, ins), CASE WHEN n = ANY (adds) THEN 'yes' ELSE 'no' END, format('%s: person %s adds', tbl, n)) FROM rules, generate_series(1, 8) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('UPDATE %I SET %I = %I', tbl, col, col)), CASE WHEN n = ANY (changes) THEN 'yes' ELSE 'no' END, format('%s: person %s changes', tbl, n)) FROM rules, generate_series(1, 8) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('DELETE FROM %I', tbl)), CASE WHEN n = ANY (removes) THEN 'yes' ELSE 'no' END, format('%s: person %s removes', tbl, n)) FROM rules, generate_series(1, 8) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('SELECT 1 FROM %I', tbl)), CASE WHEN n = 7 THEN 'no' ELSE 'yes' END, format('%s: person %s reads', tbl, n)) FROM rules, generate_series(1, 8) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, $$INSERT INTO maintenance_requests (org_id, submitted_by, description) VALUES ('a283aaaa-0000-0000-0000-000000000000', 'a2830000-0000-0000-0000-000000000005', 'Leak')$$),
  CASE WHEN n = 5 THEN 'yes' ELSE 'no' END, format('person %s reports a leak as person 5', n)) FROM generate_series(1, 8) n;
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, ins), 'no', tbl || ': a signed-out person cannot add') FROM rules;
SELECT is(pg_temp.can(NULL, format('SELECT 1 FROM %I', tbl)), 'no', tbl || ': or read') FROM rules;

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
