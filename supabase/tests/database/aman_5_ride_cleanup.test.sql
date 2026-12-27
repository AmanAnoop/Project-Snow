-- Safe Rides: private details go on time (migration 347). Run with: supabase test db
-- People: 1 risk manager, 2 member who drives, 3 another member, 4 suspended risk manager, 5 another chapter's president, 6 suspended member, 0 signed out, 99 the server.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3470000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'p347-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a347aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A347ONE1', 'a347-one', '{"platform_modules": {"safe_rides": true}}'), ('a347bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A347TWO2', 'a347-two', '{"platform_modules": {"safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3470000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a347aaaa', 'risk_manager', 'active'), (2, 'a347aaaa', 'general_member', 'active'), (3, 'a347aaaa', 'general_member', 'active'), (4, 'a347aaaa', 'risk_manager', 'suspended'), (5, 'a347bbbb', 'president', 'active'), (6, 'a347aaaa', 'general_member', 'suspended')) AS p(n, o, r, s);
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3470000-0000-0000-0000-000000000001', 'a347aaaa-0000-0000-0000-000000000000', 'Formal', now() - interval '1 hour', now() + interval '3 hours');
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES ('a3470000-0000-0000-0000-000000000001', 'a347aaaa-0000-0000-0000-000000000000', 'House', 30.6, -96.3);

-- What person n gets back: the answer, 'null', or the refusal's code.
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF n <> 99 THEN PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3470000-0000-0000-0001-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true); END IF;
  EXECUTE 'SET LOCAL ROLE ' || CASE n WHEN 99 THEN 'service_role' WHEN 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  -- Ids and empty answers both mean it went through.
  RETURN CASE WHEN v IS NULL OR v = '' OR length(v) = 36 THEN 'done' ELSE v END;
END;
$$;
INSERT INTO ride_drivers (id, event_id, user_id, first_name, phone, car, seats, confirmed_at, approved_at, on_duty, lat, lng, seen_at) VALUES ('a3471000-0000-0000-0000-000000000001', 'a3470000-0000-0000-0000-000000000001', 'a3470000-0000-0000-0001-000000000002', 'Dee', '+15550100020', 'Blue Civic', 4, now(), now(), true, 30, -96, now());
INSERT INTO ride_runs (id, event_id, driver_id) VALUES ('a3475000-0000-0000-0000-000000000001', 'a3470000-0000-0000-0000-000000000001', 'a3471000-0000-0000-0000-000000000001');
INSERT INTO ride_requests (event_id, rider_name, phone, address, lat, lng, status, run_id, drop_order, group_size, front_at, front_reason, first_requested_at, picked_up_at)
SELECT 'a3470000-0000-0000-0000-000000000001', s, '+1555010010' || n, 'Street ' || s, 30.61, -96.31, s, CASE WHEN s NOT IN ('waiting', 'no_show') THEN 'a3475000-0000-0000-0000-000000000001'::uuid END, CASE WHEN s NOT IN ('waiting', 'no_show') THEN n END, 1, now(), 'Feels sick',
  now() - interval '30 minutes', CASE WHEN s = 'picked_up' THEN now() - interval '10 minutes' END
FROM unnest(ARRAY['waiting', 'assigned', 'arrived', 'picked_up', 'no_show']) WITH ORDINALITY AS x(s, n);
-- One more, whose driver did say they got home.
INSERT INTO ride_requests (event_id, rider_name, status, run_id, drop_order, first_requested_at, picked_up_at) VALUES ('a3470000-0000-0000-0000-000000000001', 'home', 'dropped_off', 'a3475000-0000-0000-0000-000000000001', 9, now() - interval '30 minutes', now() - interval '5 minutes');
INSERT INTO ride_links (id, event_id, kind, label, token_hash) VALUES (gen_random_uuid(), 'a3470000-0000-0000-0000-000000000001', 'rider', 'Theta', repeat('a', 64));
UPDATE ride_events SET officer_phone = '+15550100001', code_hash = repeat('b', 64);
-- How long ago the event ended, and then the job runs.
CREATE FUNCTION pg_temp.after(p interval) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET starts_at = now() - p - interval '4 hours', ends_at = now() - p WHERE id = 'a3470000-0000-0000-0000-000000000001';
  PERFORM public.ride_clean_up();
END;
$$;
CREATE FUNCTION pg_temp.left_over() RETURNS text LANGUAGE sql AS $$
  SELECT count(address) || ' addresses, ' || count(lat) || ' points, ' || count(phone) || ' phones, ' || count(front_reason) || ' reasons, ' || count(*) || ' rides' FROM public.ride_requests $$;

SELECT is(pg_temp.ask(n, 'ride_clean_up()'), '42501', 'person ' || n || ' can''t run it') FROM unnest(ARRAY[0, 1, 2]) AS n;
SELECT pg_temp.after('3 hours');
SELECT is(pg_temp.left_over(), '5 addresses, 5 points, 5 phones, 5 reasons, 6 rides', 'right after the event people may still be on their way');

UPDATE organizations SET settings = '{}' WHERE id = 'a347aaaa-0000-0000-0000-000000000000';
SELECT pg_temp.after('23 hours 30 minutes');
SELECT is(pg_temp.left_over(), '0 addresses, 0 points, 5 phones, 5 reasons, 6 rides', 'within a day every address is gone, also with the feature turned off');
SELECT is((SELECT string_agg(rider_name || ' ' || status, ', ' ORDER BY rider_name) FROM ride_requests), 'arrived unfinished, assigned unfinished, home dropped_off, no_show no_show, picked_up unfinished, waiting unfinished', 'every ride is closed, and nobody is said to be home without a confirmed drop-off');
SELECT is((SELECT on_duty || ' ' || (seen_at IS NULL) || ' ' || (lat IS NULL) || ' ' || (ended_at IS NOT NULL) FROM ride_drivers), 'false true true true', 'the car''s place too');
SELECT ok((SELECT finished_at IS NOT NULL FROM ride_runs) AND (SELECT closed_at IS NOT NULL AND code_hash IS NULL FROM ride_events), 'the drive and the code are over');

SELECT pg_temp.after('6 days');
SELECT is(pg_temp.left_over(), '0 addresses, 0 points, 5 phones, 5 reasons, 6 rides', 'phones stay a week, for something left in a car');
SELECT pg_temp.after('7 days 1 hour');
SELECT is(pg_temp.left_over(), '0 addresses, 0 points, 0 phones, 0 reasons, 6 rides', 'then phones and reasons go');
SELECT ok((SELECT phone IS NULL FROM ride_drivers) AND (SELECT officer_phone IS NULL FROM ride_events), 'the driver''s and the officer''s too');

SELECT pg_temp.after('29 days');
SELECT is((SELECT count(*) FROM ride_totals), 0::bigint, 'the log stays a month');
SELECT pg_temp.after('31 days');
SELECT pg_temp.after('32 days');
SELECT is((SELECT count(*) FROM ride_requests) + (SELECT count(*) FROM ride_drivers) + (SELECT count(*) FROM ride_runs) + (SELECT count(*) FROM ride_links) + (SELECT count(*) FROM ride_events), 0::bigint, 'then nothing of the night is left');
SELECT is((SELECT concat_ws(' ', asked, home, cancelled, no_show, unfinished, drivers, drives, average_wait_minutes, longest_wait_minutes) FROM ride_totals), '6 1 0 1 4 1 1 23 25', 'only the totals, counted once: one home, because one drop-off was confirmed');

UPDATE organizations SET settings = '{"platform_modules": {"safe_rides": true}}' WHERE id = 'a347aaaa-0000-0000-0000-000000000000';
SELECT is(pg_temp.ask(n, '(SELECT count(*) FROM ride_totals)'), a, who) FROM (VALUES (1, '1', 'an officer reads them'), (2, '0', 'a member doesn''t'), (4, '0', 'nor a suspended officer'), (5, '0', 'nor another chapter'), (0, '42501', 'nor someone signed out')) AS p(n, a, who);

SELECT * FROM finish();
ROLLBACK;
