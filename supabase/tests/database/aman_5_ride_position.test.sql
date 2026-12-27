-- Safe Rides: where the car is now, and last call (migration 345). Run with: supabase test db
-- People: 1 risk manager, 2 member who drives, 3 another member, 4 suspended risk manager, 5 another chapter's president, 6 suspended member, 0 signed out, 99 the server.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3450000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'p345-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a345aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A345ONE1', 'a345-one', '{"platform_modules": {"safe_rides": true}}'), ('a345bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A345TWO2', 'a345-two', '{"platform_modules": {"safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3450000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a345aaaa', 'risk_manager', 'active'), (2, 'a345aaaa', 'general_member', 'active'), (3, 'a345aaaa', 'general_member', 'active'), (4, 'a345aaaa', 'risk_manager', 'suspended'), (5, 'a345bbbb', 'president', 'active'), (6, 'a345aaaa', 'general_member', 'suspended')) AS p(n, o, r, s);
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3450000-0000-0000-0000-000000000001', 'a345aaaa-0000-0000-0000-000000000000', 'Formal', now() - interval '1 hour', now() + interval '3 hours');
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES ('a3450000-0000-0000-0000-000000000001', 'a345aaaa-0000-0000-0000-000000000000', 'House', 30.6, -96.3);

-- What person n gets back: the answer, 'null', or the refusal's code.
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF n <> 99 THEN PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3450000-0000-0000-0001-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true); END IF;
  EXECUTE 'SET LOCAL ROLE ' || CASE n WHEN 99 THEN 'service_role' WHEN 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  -- Ids and empty answers both mean it went through.
  RETURN CASE WHEN v IS NULL OR v = '' OR length(v) = 36 THEN 'done' ELSE v END;
END;
$$;
INSERT INTO ride_drivers (id, event_id, user_id, first_name, car, seats, confirmed_at, approved_at, on_duty) VALUES ('a3451000-0000-0000-0000-000000000001', 'a3450000-0000-0000-0000-000000000001', 'a3450000-0000-0000-0001-000000000002', 'Dee', 'Blue Civic', 4, now(), now(), true);
INSERT INTO ride_requests (id, event_id, rider_name, address, lat, lng, token_hash) SELECT ('a3452000-0000-0000-0000-00000000000' || n)::uuid, 'a3450000-0000-0000-0000-000000000001', 'Rider ' || n, 'Street ' || n, 30.61, -96.31, encode(sha256(('ride ' || n)::bytea), 'hex') FROM generate_series(1, 3) n;
CREATE FUNCTION pg_temp.place(n int, p_lat numeric DEFAULT 30.5) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(n, format('ride_driver_place(''a3450000-0000-0000-0000-000000000001'', NULL, %s, -96.2)', p_lat)) $$;
CREATE FUNCTION pg_temp.kept() RETURNS text LANGUAGE sql AS $$ SELECT coalesce((SELECT lat::text FROM public.ride_drivers WHERE id = 'a3451000-0000-0000-0000-000000000001'), 'nothing') $$;
CREATE FUNCTION pg_temp.sees(p_rider int) RETURNS text LANGUAGE sql AS $$ SELECT coalesce(public.ride_car_place(encode(sha256(('ride ' || p_rider)::bytea), 'hex')) ->> 'lat', 'nothing') $$;

SELECT is(pg_temp.place(2), 'done', 'without a drive the driver''s phone may say where it is');
SELECT is(pg_temp.kept(), 'nothing', 'and it isn''t kept');
SELECT isnt(ride_reserve_run('a3450000-0000-0000-0000-000000000001', 'a3451000-0000-0000-0000-000000000001', ARRAY['a3452000-0000-0000-0000-000000000001', 'a3452000-0000-0000-0000-000000000002']::uuid[], '{}'), NULL, 'two riders get the car');
SELECT is(pg_temp.sees(1), 'nothing', 'before the phone says anything there is nothing to see');
SELECT pg_temp.place(2, 30.5);
SELECT pg_temp.place(2, 30.55);
SELECT is(pg_temp.kept(), '30.55', 'only the latest place is kept');
SELECT pg_temp.place(n, 10) FROM unnest(ARRAY[1, 3, 4, 5]) AS n;
SELECT is(pg_temp.kept(), '30.55', 'nobody else can move the car');
SELECT is(pg_temp.place(0), '42501', 'least of all someone signed out');
SELECT is(pg_temp.sees(n), '30.55', 'rider ' || n || ' sees the car that comes for them') FROM unnest(ARRAY[1, 2]) AS n;
SELECT is(pg_temp.sees(3), 'nothing', 'someone still in line sees no car');
SELECT is(pg_temp.ask(n, 'ride_car_place(''x'')'), '42501', 'person ' || n || ' can''t ask the database for a car') FROM unnest(ARRAY[0, 1, 2]) AS n;
SELECT is(jsonb_array_length(pg_temp.ask(1, 'ride_car_places(''a3450000-0000-0000-0000-000000000001'')')::jsonb), 1, 'an officer sees every car');
SELECT is(pg_temp.ask(n, 'ride_car_places(''a3450000-0000-0000-0000-000000000001'')'), '42501', 'person ' || n || ' doesn''t') FROM unnest(ARRAY[0, 2, 3, 4, 5]) AS n;
UPDATE ride_requests SET status = 'picked_up' WHERE run_id IS NOT NULL;
SELECT is(pg_temp.sees(n), 'nothing', 'once in the car, rider ' || n || ' doesn''t, or they would see where the others live') FROM unnest(ARRAY[1, 2]) AS n;
SELECT pg_temp.ask(1, 'ride_mark_home(''a3452000-0000-0000-0000-000000000001'')');
SELECT pg_temp.ask(1, 'ride_mark_home(''a3452000-0000-0000-0000-000000000002'')');
SELECT is(pg_temp.kept(), 'nothing', 'after the drive the place is gone');

CREATE FUNCTION pg_temp.last_call(n int, p_on boolean) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(n, format('ride_last_call(''a3450000-0000-0000-0000-000000000001'', %L)', p_on)) $$;
SELECT is(pg_temp.last_call(n, true), '42501', 'person ' || n || ' can''t make the last call') FROM unnest(ARRAY[0, 2, 3, 4, 5]) AS n;
SELECT is(pg_temp.last_call(1, true), 'done', 'an officer can');
SELECT is((SELECT last_call_at IS NOT NULL FROM ride_events WHERE event_id = 'a3450000-0000-0000-0000-000000000001'), true, 'and it is on');
SELECT is(pg_temp.last_call(1, false), 'done', 'and take it back');
SELECT is((SELECT last_call_at IS NULL FROM ride_events WHERE event_id = 'a3450000-0000-0000-0000-000000000001'), true, 'so it is off again');

SELECT * FROM finish();
ROLLBACK;
