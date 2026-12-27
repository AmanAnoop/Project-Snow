-- A guest's pass (migration 366). Run with: supabase test db
-- 1 social chair, 2 the host. Guests 1 to 5 of the Mixer; guest 6 of another event.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"party_door": true, "safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3660000-0000-0000-0000-00000000000' || g)::uuid, 'p366-' || g || '@test.local' FROM generate_series(1, 2) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES ('a366aaaa-0000-0000-0000-000000000000', 'Chapter 366', 'fraternity', 'A366ONE1', 'a366-one', '{"platform_modules": {"party_door": true, "safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status) SELECT 'a366aaaa-0000-0000-0000-000000000000', ('a3660000-0000-0000-0000-00000000000' || n)::uuid, CASE n WHEN 1 THEN 'social_chair' ELSE 'general_member' END, 'active' FROM generate_series(1, 2) n;
INSERT INTO member_profiles (org_id, user_id, full_name, email) VALUES ('a366aaaa-0000-0000-0000-000000000000', 'a3660000-0000-0000-0000-000000000002', 'Alex Kim', 'alex@p366.test');
CREATE FUNCTION pg_temp.ev(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3663000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.guest(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3664000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.h(n int) RETURNS text LANGUAGE sql AS $$ SELECT repeat(n::text, 64) $$;
INSERT INTO events (id, org_id, title, location, address, starts_at, ends_at) SELECT pg_temp.ev(n), 'a366aaaa-0000-0000-0000-000000000000', 'Mixer ' || n, 'The house', '1 Private Street', now() - interval '1 hour', now() + interval '3 hours' FROM generate_series(1, 2) n;
INSERT INTO event_guests (id, event_id, guest_name, guest_phone, host_user_id) SELECT pg_temp.guest(n), pg_temp.ev(CASE n WHEN 6 THEN 2 ELSE 1 END), 'Guest ' || n, '+1555010000' || n, 'a3660000-0000-0000-0000-000000000002' FROM generate_series(1, 6) n;
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES (pg_temp.ev(1), 'a366aaaa-0000-0000-0000-000000000000', 'House', 30.6, -96.3);
SELECT ok(guest_pass_set(pg_temp.guest(n), pg_temp.h(n)), 'guest ' || n || ' gets a pass') FROM generate_series(1, 6) n;

SELECT is(guest_pass_view(pg_temp.h(1)) - 'starts_at' - 'ends_at' - 'time_zone', '{"state": "ready", "rides": true, "guest": "Guest 1", "host": "Alex", "event": "Mixer 1", "place": "The house"}'::jsonb, 'a pass shows its own guest, the host''s first name and the event');
SELECT ok(guest_pass_view(pg_temp.h(1))::text !~ 'Guest 2|Private Street|555010|Kim', 'and no other guest, address, phone or full name');
SELECT is(guest_pass_view(pg_temp.h(9)), NULL, 'a pass that was never made shows nothing');

-- ── At the door ──────────────────────────────────────────────
CREATE FUNCTION pg_temp.scan(n int, e int DEFAULT 1) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a3660000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  v := public.door_admit(('a3663000-0000-0000-0000-00000000000' || e)::uuid, 'pass', NULL, gen_random_uuid(), repeat(n::text, 64)) ->> 'result';
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
SELECT is(pg_temp.scan(1, 2), 'not_on_list', 'it doesn''t open another event');
SELECT is(pg_temp.scan(1), 'in', 'it opens its own');
SELECT is(pg_temp.scan(1), 'already', 'once');
SELECT is(guest_pass_view(pg_temp.h(1)) ->> 'state', 'inside', 'and then says they are inside');

-- ── Getting home, however the night went ─────────────────────
UPDATE event_guests SET status = 'left' WHERE id = pg_temp.guest(2);
UPDATE event_guests SET status = 'turned_away' WHERE id = pg_temp.guest(3);
UPDATE event_guests SET status = 'removed' WHERE id = pg_temp.guest(4);
SELECT is((guest_pass_view(pg_temp.h(n)) ->> 'state') || ' ' || (guest_pass_view(pg_temp.h(n)) ->> 'rides'), s || ' true', 'someone who is ' || s || ' is still offered a ride') FROM (VALUES (2, 'left'), (3, 'turned_away'), (4, 'removed')) v(n, s);
SELECT is(guest_pass_view(pg_temp.h(4)) ? 'event', false, 'someone taken off the list sees nothing of the event');
SELECT is(count(DISTINCT guest_pass_ride(pg_temp.h(n), ('a3665000-0000-0000-0000-00000000000' || n)::uuid, encode(sha256(n::text::bytea), 'hex'))), 1::bigint, 'every pass of the event opens the same link home') FROM generate_series(1, 4) n;
SELECT is((SELECT count(*) || ' ' || count(rider_limit) FROM ride_links WHERE event_id = pg_temp.ev(1)), '1 0', 'made once, without a limit');
SELECT is(guest_pass_ride(pg_temp.h(6), gen_random_uuid(), repeat('a', 64)), NULL, 'where rides aren''t on there is none');

-- ── After the event ──────────────────────────────────────────
UPDATE events SET starts_at = now() - interval '5 hours', ends_at = now() - interval '1 hour' WHERE id = pg_temp.ev(1);
SELECT is(guest_pass_view(pg_temp.h(5)), '{"state": "over", "rides": true}'::jsonb, 'the pass stops, and says only that, with the way home');
SELECT is(pg_temp.scan(5), 'event_over', 'the door doesn''t take it any more');
SELECT ok(guest_pass_ride(pg_temp.h(5), gen_random_uuid(), repeat('b', 64)) IS NOT NULL, 'a ride home is still there');
UPDATE events SET starts_at = now() - interval '9 hours', ends_at = now() - interval '4 hours' WHERE id = pg_temp.ev(1);
SELECT is(guest_pass_view(pg_temp.h(5)), '{"state": "over", "rides": false}'::jsonb, 'until rides close too');

UPDATE organizations SET settings = '{}' WHERE id = 'a366aaaa-0000-0000-0000-000000000000';
SELECT is(guest_pass_view(pg_temp.h(6)), NULL, 'with the switch off a pass shows nothing');
SELECT is(guest_pass_set(pg_temp.guest(6), pg_temp.h(7)), false, 'and none is made');
SELECT ok(NOT has_function_privilege(r, f, 'EXECUTE'), r || ' can''t call ' || f) FROM unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['guest_pass_set(uuid, text)', 'guest_pass_view(text)', 'guest_pass_ride(text, uuid, text)']) f;

SELECT * FROM finish();
ROLLBACK;
