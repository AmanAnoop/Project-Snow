-- A check-in follows one rule, at the door and in the table (migration 273).
-- Run with: supabase test db
-- People: 1 social chair, 2 treasurer, 3 advisor, 4 member, 5 suspended social chair,
-- 6 another chapter's owner, 7 member with a door seat, 8 one-night helper.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2350000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p235-' || g || '@test.local' FROM generate_series(1, 8) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a235aaaa-0000-0000-0000-000000000000', 'Door chapter', 'fraternity', 'A235ONE1', 'a235-one'),
  ('a235bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A235TWO2', 'a235-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 6 THEN 'a235bbbb-0000-0000-0000-000000000000' ELSE 'a235aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2350000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'social_chair', 'active'), (2, 'treasurer', 'active'), (3, 'advisor', 'active'), (4, 'general_member', 'active'),
  (5, 'social_chair', 'suspended'), (6, 'owner', 'active'), (7, 'general_member', 'active'), (8, 'general_member', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a2352000-0000-0000-0000-' || right(user_id::text, 12))::uuid, org_id, user_id, 'Person', right(user_id::text, 12) || '@p235.test'
FROM org_members WHERE org_id IN ('a235aaaa-0000-0000-0000-000000000000', 'a235bbbb-0000-0000-0000-000000000000');
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a2353000-0000-0000-0000-000000000001', 'a235aaaa-0000-0000-0000-000000000000', 'p235_door', 'Test door seat');
INSERT INTO position_permissions (position_id, permission) VALUES ('a2353000-0000-0000-0000-000000000001', 'scan_tickets');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a235aaaa-0000-0000-0000-000000000000', 'a2353000-0000-0000-0000-000000000001', 'a2350000-0000-0000-0000-000000000007');
INSERT INTO events (id, org_id, title, type, starts_at, ends_at, status) VALUES
  ('a2354000-0000-0000-0000-000000000001', 'a235aaaa-0000-0000-0000-000000000000', 'Tonight', 'mixer', now(), now() + interval '4 hours', 'upcoming'),
  ('a2354000-0000-0000-0000-000000000002', 'a235aaaa-0000-0000-0000-000000000000', 'Called off', 'mixer', now(), now() + interval '4 hours', 'upcoming');
INSERT INTO event_access_grants (event_id, org_id, user_id, permission, expires_at) VALUES
  ('a2354000-0000-0000-0000-000000000001', 'a235aaaa-0000-0000-0000-000000000000', 'a2350000-0000-0000-0000-000000000008', 'scan_tickets', now() + interval '10 hours');
-- Everyone here is going, themselves included.
INSERT INTO event_rsvps (event_id, member_id, user_id, status)
SELECT e.id, mp.id, mp.user_id, 'going' FROM events e JOIN member_profiles mp ON mp.org_id = e.org_id
WHERE e.org_id = 'a235aaaa-0000-0000-0000-000000000000';
UPDATE events SET status = 'cancelled' WHERE id = 'a2354000-0000-0000-0000-000000000002';

-- Runs s as person n and puts everything back: 'yes', 'no' or the error code.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a2350000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  BEGIN
    EXECUTE s;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN v_rows > 0 THEN 'yes' ELSE 'no' END;
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM;
    WHEN insufficient_privilege OR no_data_found THEN RETURN 'no';
    WHEN OTHERS THEN RETURN SQLSTATE;
  END;
END;
$$;

SET LOCAL ROLE authenticated;
-- The door screen and the table give the same answer for every office.
SELECT is(pg_temp.can(n, $$SELECT public.event_door_check_in('a2354000-0000-0000-0000-000000000001', 'member', 'a2352000-0000-0000-0000-000000000004')$$),
  door, who || ' at the door') FROM (VALUES (1, 'the social chair', 'yes'), (2, 'the treasurer', 'no'), (3, 'the advisor', 'no'), (4, 'a member', 'no'),
  (5, 'a suspended social chair', 'no'), (6, 'another chapter''s owner', 'no'), (7, 'a member with a door seat', 'yes'), (8, 'a one-night helper', 'yes')) AS p(n, who, door);
SELECT is(pg_temp.can(n, $$UPDATE event_rsvps SET checked_in = true WHERE event_id = 'a2354000-0000-0000-0000-000000000001' AND member_id = 'a2352000-0000-0000-0000-000000000004'$$),
  answer, who || ' in the table') FROM (VALUES (1, 'the social chair', 'yes'), (2, 'the treasurer', 'no'), (3, 'the advisor', 'no'), (4, 'a member, for themselves', 'no'),
  (5, 'a suspended social chair', 'no'), (6, 'another chapter''s owner', 'no'), (7, 'a door seat uses the door screen', 'no'), (8, 'a one-night helper uses the door screen', 'no')) AS p(n, who, answer);

SELECT is(pg_temp.can(n, $$INSERT INTO event_rsvps (event_id, guest_name, status, checked_in) VALUES ('a2354000-0000-0000-0000-000000000001', 'Walk-in', 'going', true)$$),
  CASE WHEN n = 1 THEN 'yes' ELSE 'no' END, format('person %s adds a guest already checked in', n)) FROM generate_series(1, 8) n;
SELECT is(pg_temp.can(2, $$INSERT INTO event_rsvps (event_id, guest_name, status, check_in_method) VALUES ('a2354000-0000-0000-0000-000000000001', 'Guest', 'going', 'manual')$$),
  'no', 'the way someone checked in follows the rule too');
SELECT is(pg_temp.can(2, $$UPDATE event_rsvps SET member_id = 'a2352000-0000-0000-0000-000000000005' WHERE event_id = 'a2354000-0000-0000-0000-000000000001' AND member_id = 'a2352000-0000-0000-0000-000000000004'$$),
  'no', 'so does moving an RSVP to someone else');

-- A cancelled event takes no check-ins either way.
SELECT is(pg_temp.can(1, $$SELECT public.event_door_check_in('a2354000-0000-0000-0000-000000000002', 'member', 'a2352000-0000-0000-0000-000000000004')$$), 'P0001', 'no check-in at the door of a cancelled event');
SELECT is(pg_temp.can(1, $$UPDATE event_rsvps SET checked_in = true WHERE event_id = 'a2354000-0000-0000-0000-000000000002' AND member_id = 'a2352000-0000-0000-0000-000000000004'$$), 'P0001', 'or in the table');

-- RSVPs themselves are unchanged.
SELECT is(pg_temp.can(4, $$UPDATE event_rsvps SET status = 'not_going' WHERE event_id = 'a2354000-0000-0000-0000-000000000001' AND member_id = 'a2352000-0000-0000-0000-000000000004'$$), 'yes', 'a member changes their own RSVP');
SELECT is(pg_temp.can(2, $$INSERT INTO event_rsvps (event_id, guest_name, status) VALUES ('a2354000-0000-0000-0000-000000000001', 'Guest', 'going')$$), 'yes', 'the treasurer still adds a guest who is going');

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
UPDATE event_rsvps SET checked_in = true;
SELECT throws_ok($$INSERT INTO event_rsvps (event_id, guest_name, status, checked_in) VALUES ('a2354000-0000-0000-0000-000000000001', 'X', 'going', true)$$, '42501', NULL, 'a signed-out person checks nobody in');
RESET ROLE;
SELECT is((SELECT count(*) FROM event_rsvps WHERE checked_in AND event_id IN ('a2354000-0000-0000-0000-000000000001', 'a2354000-0000-0000-0000-000000000002')), 0::bigint, 'and nothing was left behind');

SELECT * FROM finish();
ROLLBACK;
