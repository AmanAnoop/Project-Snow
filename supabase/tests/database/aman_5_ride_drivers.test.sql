-- Safe Rides: drivers, their switch, and officers running the night (migration 344). Run with: supabase test db
-- People: 1 risk manager, 2 member who drives, 3 another member, 4 suspended risk manager, 5 another chapter's president, 6 suspended member, 0 signed out, 99 the server.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3440000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'p344-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a344aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A344ONE1', 'a344-one', '{"platform_modules": {"safe_rides": true}}'), ('a344bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A344TWO2', 'a344-two', '{"platform_modules": {"safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3440000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a344aaaa', 'risk_manager', 'active'), (2, 'a344aaaa', 'general_member', 'active'), (3, 'a344aaaa', 'general_member', 'active'), (4, 'a344aaaa', 'risk_manager', 'suspended'), (5, 'a344bbbb', 'president', 'active'), (6, 'a344aaaa', 'general_member', 'suspended')) AS p(n, o, r, s);
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3440000-0000-0000-0000-000000000001', 'a344aaaa-0000-0000-0000-000000000000', 'Formal', now() - interval '1 hour', now() + interval '3 hours');
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES ('a3440000-0000-0000-0000-000000000001', 'a344aaaa-0000-0000-0000-000000000000', 'House', 30.6, -96.3);

-- What person n gets back: the answer, 'null', or the refusal's code.
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF n <> 99 THEN PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3440000-0000-0000-0001-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true); END IF;
  EXECUTE 'SET LOCAL ROLE ' || CASE n WHEN 99 THEN 'service_role' WHEN 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  -- Ids and empty answers both mean it went through.
  RETURN CASE WHEN v IS NULL OR v = '' OR length(v) = 36 THEN 'done' ELSE v END;
END;
$$;
CREATE FUNCTION pg_temp.signs_up(n int, p_seats int DEFAULT 4, p_sure boolean DEFAULT true) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.ask(n, format('ride_driver_sign_up(''a3440000-0000-0000-0000-000000000001'', ''Dee'', ''+15550100020'', ''Blue Civic'', %s, %L)', p_seats, p_sure)) $$;
CREATE FUNCTION pg_temp.duty(n int, p_action text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(n, format('ride_driver_duty(''a3440000-0000-0000-0000-000000000001'', NULL, %L)', p_action)) $$;
CREATE FUNCTION pg_temp.car() RETURNS public.ride_drivers LANGUAGE sql AS $$ SELECT d FROM public.ride_drivers d WHERE d.user_id = 'a3440000-0000-0000-0001-000000000002' $$;
CREATE FUNCTION pg_temp.officer(n int, p_action text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(n, format('ride_set_driver(%L, %L)', (pg_temp.car()).id, p_action)) $$;
CREATE FUNCTION pg_temp.rider(p_n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3442000-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.is_now(p_n int) RETURNS text LANGUAGE sql AS $$ SELECT status FROM public.ride_requests WHERE id = pg_temp.rider(p_n) $$;
CREATE FUNCTION pg_temp.reserve(p_n int) RETURNS boolean LANGUAGE sql AS $$ SELECT public.ride_reserve_run('a3440000-0000-0000-0000-000000000001', (pg_temp.car()).id, ARRAY[pg_temp.rider(p_n)], '{}') IS NOT NULL $$;

-- ── Offering to drive, and the officer's yes ─────────────────
SELECT is(pg_temp.signs_up(n), '42501', who || ' can''t offer to drive') FROM (VALUES (6, 'a suspended member'), (5, 'another chapter''s president'), (0, 'someone signed out')) AS p(n, who);
SELECT is(pg_temp.signs_up(2, 4, false), 'P0001', 'a driver confirms that they are sober, licensed and insured');
SELECT is(pg_temp.signs_up(2), 'done', 'a member offers to drive');
SELECT is(pg_temp.signs_up(2, 3), 'done', 'and changes their seats');
SELECT is((SELECT count(*) || ' ' || max(seats) FROM ride_drivers), '1 3', 'as one driver');
SELECT is(pg_temp.duty(2, 'on'), '42501', 'nobody drives before an officer approves them');
SELECT is(pg_temp.officer(n, 'approve'), '42501', who || ' can''t approve a driver') FROM (VALUES (2, 'the driver'), (3, 'a member'), (4, 'a suspended risk manager'), (5, 'another chapter''s president'), (0, 'someone signed out')) AS p(n, who);
SELECT is(pg_temp.officer(1, 'approve'), 'done', 'the risk manager approves them');
SELECT is((pg_temp.car()).on_duty, false, 'they start when they are ready');
SELECT is(pg_temp.duty(3, 'on'), '42501', 'someone else can''t start for them');
SELECT is(pg_temp.duty(2, 'on'), 'done', 'they start driving');

-- ── Looking at the line on time ──────────────────────────────
SELECT is(pg_temp.ask(99, 'ride_claim_match(''a3440000-0000-0000-0000-000000000001'')'), 'false', 'with nobody waiting there is nothing to do');
INSERT INTO ride_requests (id, event_id, rider_name, address, lat, lng) SELECT pg_temp.rider(n), 'a3440000-0000-0000-0000-000000000001', 'Rider ' || n, 'Street ' || n, 30.61, -96.31 FROM generate_series(1, 3) n;
SELECT is(pg_temp.ask(99, 'ride_claim_match(''a3440000-0000-0000-0000-000000000001'')'), 'true', 'someone waits and a car is free');
SELECT is(pg_temp.ask(99, 'ride_claim_match(''a3440000-0000-0000-0000-000000000001'')'), 'false', 'and only one page looks at a time');
SELECT is(pg_temp.ask(n, f), '42501', 'person ' || n || ' can''t call ' || split_part(f, '(', 1)) FROM unnest(ARRAY[0, 1, 2]) AS n,
  unnest(ARRAY['ride_claim_match(''a3440000-0000-0000-0000-000000000001'')', 'ride_set_back(NULL, now())', 'ride_set_match_after(NULL, now())', 'ride_release_driver(NULL)']) AS f;

-- ── A car that can't go on ───────────────────────────────────
SELECT ok(pg_temp.reserve(1), 'the car gets a rider');
SELECT is(pg_temp.signs_up(2, 6), 'P0001', 'a driver can''t change their seats during a drive');
SELECT is(pg_temp.duty(2, 'problem'), 'done', 'the driver has a problem');
SELECT is((SELECT status || ' ' || (front_at IS NOT NULL) || ' ' || address FROM ride_requests WHERE id = pg_temp.rider(1)), 'waiting true Street 1', 'the rider is first in line, with their address');
SELECT ok(NOT pg_temp.reserve(1), 'and that car gets nobody else');
SELECT ok(pg_temp.ask(1, 'ride_crew(''a3440000-0000-0000-0000-000000000001'')')::jsonb -> 'problems' ? (pg_temp.car()).id::text, 'the officer sees which car');
SELECT is(pg_temp.ask(1, 'ride_crew(''a3440000-0000-0000-0000-000000000001'')')::jsonb -> 'on_shift', '[]'::jsonb, 'without the shifts feature nobody is listed from a shift');
SELECT is(pg_temp.ask(n, 'ride_crew(''a3440000-0000-0000-0000-000000000001'')'), '42501', 'person ' || n || ' can''t see the crew') FROM unnest(ARRAY[0, 2, 3, 4, 5]) AS n;
SELECT is(pg_temp.duty(2, 'on'), 'done', 'the car works again');
SELECT ok((pg_temp.car()).problem_at IS NULL, 'and the note is gone');

-- ── Riders in the car ────────────────────────────────────────
SELECT ok(pg_temp.reserve(1), 'the car goes out');
UPDATE ride_requests SET status = 'picked_up' WHERE id = pg_temp.rider(1);
SELECT is(pg_temp.officer(1, 'end'), 'P0001', 'an officer can''t stop a driver who has riders in the car');
SELECT is(pg_temp.duty(2, 'problem'), 'done', 'the driver reports a problem on the road');
SELECT is(pg_temp.is_now(1), 'picked_up', 'whoever is in the car stays with it');
SELECT is(pg_temp.ask(n, format('ride_mark_home(%L)', pg_temp.rider(1))), '42501', 'person ' || n || ' can''t say they got home') FROM unnest(ARRAY[0, 2, 3, 4, 5]) AS n;
SELECT is(pg_temp.ask(1, format('ride_mark_home(%L)', pg_temp.rider(1))), 'done', 'an officer says they got home another way');
SELECT is((SELECT status || ' ' || num_nonnulls(address, lat, lng) FROM ride_requests WHERE id = pg_temp.rider(1)), 'dropped_off 0', 'they are home and their address is gone');
SELECT is(pg_temp.ask(1, format('ride_mark_home(%L)', pg_temp.rider(2))), 'done', 'saying it for someone still waiting');
SELECT is(pg_temp.is_now(2), 'waiting', 'changes nothing');

-- ── Stopping a driver ────────────────────────────────────────
SELECT pg_temp.duty(2, 'on');
SELECT ok(pg_temp.reserve(2), 'the car gets the next rider');
SELECT is(pg_temp.officer(1, 'end'), 'done', 'an officer stops the driver');
SELECT is(pg_temp.is_now(2), 'waiting', 'their rider is back in line');
SELECT is(pg_temp.duty(2, 'on'), '42501', 'and they can''t start again');
SELECT is(pg_temp.signs_up(2), 'done', 'they can offer again');
SELECT ok((pg_temp.car()).approved_at IS NULL, 'and need a new yes');

-- ── Off the roster during the night ──────────────────────────
DELETE FROM ride_requests; DELETE FROM ride_runs; DELETE FROM ride_drivers;
INSERT INTO ride_drivers (id, event_id, user_id, first_name, car, seats, confirmed_at, approved_at, on_duty) VALUES
  ('a3441000-0000-0000-0000-000000000002', 'a3440000-0000-0000-0000-000000000001', 'a3440000-0000-0000-0001-000000000002', 'Dee', 'Civic', 4, now(), now(), true),
  ('a3441000-0000-0000-0000-000000000003', 'a3440000-0000-0000-0000-000000000001', 'a3440000-0000-0000-0001-000000000003', 'Eli', 'Van', 4, now(), now(), true);
-- The rider is suspended too, which never matters for a ride.
INSERT INTO ride_requests (id, event_id, user_id, rider_name, address, lat, lng) VALUES (pg_temp.rider(9), 'a3440000-0000-0000-0000-000000000001', 'a3440000-0000-0000-0001-000000000006', 'Sam', 'Street', 30.61, -96.31);
CREATE FUNCTION pg_temp.cars() RETURNS text LANGUAGE sql AS $$ SELECT coalesce(string_agg(right(c ->> 'driver_id', 1), ' ' ORDER BY c ->> 'driver_id'), 'none') FROM jsonb_array_elements(public.ride_dispatch_input('a3440000-0000-0000-0000-000000000001') -> 'cars') c $$;
CREATE FUNCTION pg_temp.takes(p_driver int) RETURNS boolean LANGUAGE sql AS $$ SELECT public.ride_reserve_run('a3440000-0000-0000-0000-000000000001', ('a3441000-0000-0000-0000-00000000000' || p_driver)::uuid, ARRAY[pg_temp.rider(9)], '{}') IS NOT NULL $$;
SELECT is(pg_temp.cars(), '2 3', 'two members are driving');
UPDATE org_members SET status = 'inactive' WHERE user_id = 'a3440000-0000-0000-0001-000000000002';
SELECT is(pg_temp.cars(), '3', 'one goes off the roster while on duty, and gets no more riders');
SELECT ok(NOT pg_temp.takes(2), 'also when the choice was made just before');
SELECT ok(pg_temp.takes(3), 'the other car takes them');
SELECT is((SELECT right(n.driver_id::text, 1) FROM ride_requests r JOIN ride_runs n ON n.id = r.run_id), '3', 'and a suspended member is still driven home');
UPDATE org_members SET status = 'active' WHERE user_id = 'a3440000-0000-0000-0001-000000000002';
DELETE FROM ride_requests; DELETE FROM ride_runs; DELETE FROM ride_drivers;

-- ── The list of nights ───────────────────────────────────────
CREATE FUNCTION pg_temp.nights(n int) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(n, '(SELECT count(*) FROM ride_events_on(ARRAY[''a3440000-0000-0000-0000-000000000001'']::uuid[]))') $$;
SELECT is(pg_temp.nights(n), a, who) FROM (VALUES (1, '1', 'an officer sees the night'), (3, '1', 'so does a member'), (4, '0', 'not a suspended one'), (5, '0', 'nor another chapter'), (0, '42501', 'nor someone signed out')) AS p(n, a, who);
UPDATE organizations SET settings = '{}' WHERE id = 'a344aaaa-0000-0000-0000-000000000000';
SELECT is(pg_temp.nights(1), '0', 'with the switch off there is no night');
SELECT is(pg_temp.signs_up(3), '42501', 'and nobody offers to drive');

SELECT * FROM finish();
ROLLBACK;
