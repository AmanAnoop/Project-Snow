-- Adding and deleting events needs manage_events (migration 277). Run with: supabase test db
-- People: 1 social chair, 2 treasurer, 3 advisor, 4 member, 5 suspended social chair,
-- 6 another chapter's owner, 7 member with an events seat, 8 safety officer.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2370000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p237-' || g || '@test.local' FROM generate_series(1, 8) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a237aaaa-0000-0000-0000-000000000000', 'Event chapter', 'fraternity', 'A237ONE1', 'a237-one'),
  ('a237bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A237TWO2', 'a237-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 6 THEN 'a237bbbb-0000-0000-0000-000000000000' ELSE 'a237aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2370000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'social_chair', 'active'), (2, 'treasurer', 'active'), (3, 'advisor', 'active'), (4, 'general_member', 'active'),
  (5, 'social_chair', 'suspended'), (6, 'owner', 'active'), (7, 'general_member', 'active'), (8, 'safety_officer', 'active')) AS p(n, role, status);
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a2373000-0000-0000-0000-000000000001', 'a237aaaa-0000-0000-0000-000000000000', 'p237_events', 'Test events seat');
INSERT INTO position_permissions (position_id, permission) VALUES ('a2373000-0000-0000-0000-000000000001', 'manage_events');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a237aaaa-0000-0000-0000-000000000000', 'a2373000-0000-0000-0000-000000000001', 'a2370000-0000-0000-0000-000000000007');
INSERT INTO events (id, org_id, title, type, starts_at, status) VALUES
  ('a2374000-0000-0000-0000-000000000001', 'a237aaaa-0000-0000-0000-000000000000', 'Mixer', 'mixer', now() + interval '3 days', 'upcoming');

-- Runs s as person n and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a2370000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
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
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, $$INSERT INTO events (org_id, title, type, starts_at) VALUES ('a237aaaa-0000-0000-0000-000000000000', 'New', 'mixer', now())$$),
  CASE WHEN n IN (1, 7) THEN 'yes' ELSE 'no' END, format('person %s adds an event', n)) FROM generate_series(1, 8) n;
SELECT is(pg_temp.can(n, $$DELETE FROM events WHERE id = 'a2374000-0000-0000-0000-000000000001'$$),
  CASE WHEN n IN (1, 7) THEN 'yes' ELSE 'no' END, format('person %s deletes an event', n)) FROM generate_series(1, 8) n;
SELECT is(pg_temp.can(n, $$UPDATE events SET risk_approved = false WHERE id = 'a2374000-0000-0000-0000-000000000001'$$),
  CASE WHEN n IN (1, 2, 3, 7, 8) THEN 'yes' ELSE 'no' END, format('person %s changes an event (officers keep this for risk approval)', n)) FROM generate_series(1, 8) n;
SELECT is(pg_temp.can(n, $$SELECT 1 FROM events WHERE id = 'a2374000-0000-0000-0000-000000000001'$$),
  CASE WHEN n = 6 THEN 'no' ELSE 'yes' END, format('person %s sees the event', n)) FROM generate_series(1, 8) n;
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$INSERT INTO events (org_id, title, type, starts_at) VALUES ('a237aaaa-0000-0000-0000-000000000000', 'New', 'mixer', now())$$, '42501', NULL, 'a signed-out person adds nothing');
SELECT is((SELECT count(*) FROM events), 0::bigint, 'and sees nothing');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
