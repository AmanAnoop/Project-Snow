-- Repairs, help with dues and offline gifts by permission (migration 360). Run with: supabase test db
-- 1 president, 2 treasurer, 3 vice president, 4 advisor, 5 general member, 6 suspended president, 7 removed member,
-- 8 another chapter's owner, 9 general member with a House Manager seat, 10 the member who filed both requests.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3600000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p360-' || g || '@test.local' FROM generate_series(1, 10) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a360aaaa-0000-0000-0000-000000000000', 'Chapter 360', 'fraternity', 'A360ONE1', 'a360-one'),
  ('a360bbbb-0000-0000-0000-000000000000', 'Other 360', 'fraternity', 'A360TWO2', 'a360-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a360bbbb-0000-0000-0000-000000000000' ELSE 'a360aaaa-0000-0000-0000-000000000000' END::uuid,
  ('a3600000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'president', 'active'), (2, 'treasurer', 'active'), (3, 'vice_president', 'active'), (4, 'advisor', 'active'), (5, 'general_member', 'active'),
  (6, 'president', 'suspended'), (7, 'general_member', 'removed'), (8, 'owner', 'active'), (9, 'general_member', 'active'), (10, 'general_member', 'active')) AS p(n, role, status);
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a3603000-0000-0000-0000-000000000009', 'a360aaaa-0000-0000-0000-000000000000', 'p360_house', 'House Manager');
INSERT INTO position_permissions (position_id, permission) VALUES ('a3603000-0000-0000-0000-000000000009', 'manage_housing');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES ('a360aaaa-0000-0000-0000-000000000000', 'a3603000-0000-0000-0000-000000000009', 'a3600000-0000-0000-0000-000000000009');
INSERT INTO maintenance_requests (id, org_id, submitted_by, description, priority, status) VALUES
  ('a3601111-0000-0000-0000-000000000001', 'a360aaaa-0000-0000-0000-000000000000', 'a3600000-0000-0000-0000-000000000010', 'Leak under the sink', 'medium', 'open');
INSERT INTO hardship_requests (id, org_id, user_id, reason, status) VALUES
  ('a3602222-0000-0000-0000-000000000001', 'a360aaaa-0000-0000-0000-000000000000', 'a3600000-0000-0000-0000-000000000010', 'Lost my job', 'pending');

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3600000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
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
CREATE TEMP TABLE acts (what text, s text, who int[]);
INSERT INTO acts VALUES
  ('sees a repair request', $s$SELECT 1 FROM maintenance_requests$s$, ARRAY[1, 2, 3, 4, 9, 10]),
  ('moves a repair request', $s$UPDATE maintenance_requests SET status = 'in_progress'$s$, ARRAY[1, 2, 3, 4, 9]),
  ('sees a request for help with dues', $s$SELECT 1 FROM hardship_requests$s$, ARRAY[1, 2, 10]),
  ('decides a request for help with dues', $s$UPDATE hardship_requests SET status = 'denied'$s$, ARRAY[1, 2]);
GRANT SELECT ON acts TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, s), CASE WHEN n = ANY (who) THEN 'yes' ELSE 'no' END, format('person %s %s', n, what)) FROM acts, generate_series(1, 10) n ORDER BY what, n;
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, s), 'no', 'a signed-out person never ' || what) FROM acts;

-- ── Every role keeps exactly what it had ─────────────────────
RESET ROLE;
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_org uuid := 'a360aaaa-0000-0000-0000-000000000000';
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE org_members SET role = p_role WHERE org_id = v_org AND user_id = 'a3600000-0000-0000-0000-000000000005';
  PERFORM set_config('request.jwt.claims', '{"sub":"a3600000-0000-0000-0000-000000000005","role":"authenticated"}', true);
  RETURN format('%s %s %s',
    is_org_officer(v_org) = has_permission(v_org, 'handle_repairs'),
    org_role_in(v_org, ARRAY['owner', 'president', 'treasurer']) = has_permission(v_org, 'review_dues_help'),
    org_role_in(v_org, ARRAY['owner', 'president', 'vice_president', 'treasurer', 'philanthropy_chair']) = has_permission(v_org, 'record_gifts'));
END;
$$;
SELECT is(pg_temp.as_role(role), 't t t', role || ' has each one exactly when they were let in before') FROM (SELECT DISTINCT role FROM role_permissions) r;
SELECT pg_temp.as_role('general_member');
SELECT set_config('request.jwt.claims', '{}', true);
SELECT is((SELECT count(*) FROM permissions WHERE key IN ('handle_repairs', 'review_dues_help', 'record_gifts') AND delegable), 0::bigint, 'none of the three can be put on a seat');
SELECT ok(NOT has_function_privilege('anon', 'public.can_open_repair_photo(text)', 'EXECUTE'), 'a signed-out person can''t ask about a repair photo');

SELECT * FROM finish();
ROLLBACK;
