-- Safe Rides: who gets what, one car for each rider, and nobody refused (migration 342). Run with: supabase test db
-- People: 1 risk manager, 2 member who drives, 3 member who rides, 4 suspended risk manager, 5 another chapter's president, 6 suspended member with overdue dues.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── Two cars want the same rider at the same moment ──────────
-- On real connections. Local and CI databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a342_one', 'a342_two']) AS c;
CREATE TEMP TABLE before AS SELECT value FROM platform_settings WHERE key = 'feature_flags';
CREATE TEMP TABLE cleanup AS SELECT 'DELETE FROM public.organizations WHERE id = ''a342cccc-0000-0000-0000-000000000000''; UPDATE public.platform_settings SET value = '
  || quote_literal((SELECT value FROM before)) || '::jsonb WHERE key = ''feature_flags'''::text AS sql;
SELECT extensions.dblink_exec('a342_one', $$
  UPDATE public.platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug, settings) VALUES ('a342cccc-0000-0000-0000-000000000000', 'At once 342', 'fraternity', 'A342CCC3', 'a342-three', '{"platform_modules": {"safe_rides": true}}');
  INSERT INTO public.events (id, org_id, title, starts_at, ends_at) VALUES ('a3420000-0000-0000-0000-000000000099', 'a342cccc-0000-0000-0000-000000000000', 'Night', now() - interval '1 hour', now() + interval '3 hours');
  INSERT INTO public.ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES ('a3420000-0000-0000-0000-000000000099', 'a342cccc-0000-0000-0000-000000000000', 'House', 30, -96);
  INSERT INTO public.ride_drivers (id, event_id, token_hash, first_name, car, seats, confirmed_at, approved_at, on_duty) VALUES
    ('a3421000-0000-0000-0000-000000000091', 'a3420000-0000-0000-0000-000000000099', repeat('8', 64), 'One', 'Red', 4, now(), now(), true), ('a3421000-0000-0000-0000-000000000092', 'a3420000-0000-0000-0000-000000000099', repeat('9', 64), 'Two', 'Blue', 4, now(), now(), true);
  INSERT INTO public.ride_requests (id, event_id, rider_name, address, lat, lng) VALUES ('a3422000-0000-0000-0000-000000000099', 'a3420000-0000-0000-0000-000000000099', 'Sam', '1 Main', 30.1, -96.1);
$$);
SELECT extensions.dblink_exec('a342_one', 'BEGIN');
SELECT isnt((SELECT r FROM extensions.dblink('a342_one', $$SELECT public.ride_reserve_run('a3420000-0000-0000-0000-000000000099', 'a3421000-0000-0000-0000-000000000091', ARRAY['a3422000-0000-0000-0000-000000000099']::uuid[], '{}')::text$$) AS t(r text)), NULL, 'the first car takes the rider');
SELECT extensions.dblink_send_query('a342_two', $$SELECT public.ride_reserve_run('a3420000-0000-0000-0000-000000000099', 'a3421000-0000-0000-0000-000000000092', ARRAY['a3422000-0000-0000-0000-000000000099']::uuid[], '{}')::text$$);
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a342_two'), 1, 'the second waits its turn');
SELECT extensions.dblink_exec('a342_one', 'COMMIT');
SELECT is((SELECT r FROM extensions.dblink_get_result('a342_two') AS t(r text)), NULL, 'and then finds the rider taken');
SELECT * FROM extensions.dblink_get_result('a342_two') AS t(r text);
SELECT is((SELECT count(*) FROM ride_runs WHERE event_id = 'a3420000-0000-0000-0000-000000000099'), 1::bigint, 'one car goes');
-- Someone asks for themselves while a helper asks with the same number, at the same moment.
SELECT extensions.dblink_exec('a342_one', 'BEGIN');
SELECT isnt((SELECT r FROM extensions.dblink('a342_one', $$SELECT public.ride_request('a3420000-0000-0000-0000-000000000099', NULL, NULL, repeat('1', 64), 'Pat', '+15550100077', false, 1, '2 Main', 30.1, -96.1)::text$$) AS t(r text)), NULL, 'the first ask goes through');
SELECT extensions.dblink_send_query('a342_two', $$SELECT public.ride_request('a3420000-0000-0000-0000-000000000099', NULL, NULL, repeat('2', 64), 'Kim', '+15550100077', true, 1, '3 Main', 30.1, -96.1)::text$$);
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a342_two'), 1, 'the helper''s waits for it');
SELECT extensions.dblink_exec('a342_one', 'COMMIT');
SELECT throws_ok($$SELECT * FROM extensions.dblink_get_result('a342_two') AS t(r text)$$, 'P0001', NULL, 'and is then told about the open ride');
SELECT * FROM extensions.dblink_get_result('a342_two', false) AS t(r text);
SELECT is((SELECT count(*) FROM ride_requests WHERE phone = '+15550100077'), 1::bigint, 'one ride for the phone');
SELECT extensions.dblink_exec('a342_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM ride_requests), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a342_one', 'a342_two']) AS c;

-- ── One night ────────────────────────────────────────────────
UPDATE platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3420000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'p342-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a342aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A342ONE1', 'a342-one', '{"platform_modules": {"safe_rides": true}}'), ('a342bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A342TWO2', 'a342-two', '{"platform_modules": {"safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3420000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a342aaaa', 'risk_manager', 'active'), (2, 'a342aaaa', 'general_member', 'active'), (3, 'a342aaaa', 'general_member', 'active'), (4, 'a342aaaa', 'risk_manager', 'suspended'), (5, 'a342bbbb', 'president', 'active'), (6, 'a342aaaa', 'general_member', 'suspended')) AS p(n, o, r, s);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES ('a3423000-0000-0000-0000-000000000006', 'a342aaaa-0000-0000-0000-000000000000', 'a3420000-0000-0000-0001-000000000006', 'Owes', 'owes@p342.test');
-- A full, private, invite-only event, and someone who owes.
INSERT INTO events (id, org_id, title, starts_at, ends_at, rsvp_limit, is_private) VALUES ('a3420000-0000-0000-0000-000000000001', 'a342aaaa-0000-0000-0000-000000000000', 'Formal', now() - interval '1 hour', now() + interval '3 hours', 1, true);
INSERT INTO event_guests (event_id, guest_name) VALUES ('a3420000-0000-0000-0000-000000000001', 'The only guest');
INSERT INTO payments (org_id, member_id, amount, due_date, status) VALUES ('a342aaaa-0000-0000-0000-000000000000', 'a3423000-0000-0000-0000-000000000006', 900, current_date - 90, 'overdue');

CREATE FUNCTION pg_temp.as_person(n int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3420000-0000-0000-0001-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
END;
$$;
-- What person n gets back: the answer, 'null', or the refusal's code. Person 99 is the server.
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF n = 99 THEN SET LOCAL ROLE service_role; ELSE PERFORM pg_temp.as_person(n); END IF;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN coalesce(v, 'null');
END;
$$;
CREATE FUNCTION pg_temp.h(p text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(p::bytea), 'hex') $$;
CREATE FUNCTION pg_temp.open_night(n int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.ask(n, format('ride_open_event(''a3420000-0000-0000-0000-000000000001'', ''1 Fraternity Row'', 30.6, -96.3, ''+15550100001'', %L, 1)', pg_temp.h('code'))) $$;
SELECT is(pg_temp.open_night(n), '42501', who || ' can''t turn rides on') FROM (VALUES (2, 'a member'), (4, 'a suspended risk manager'), (5, 'another chapter''s president'), (0, 'someone signed out')) AS p(n, who);
SELECT isnt(pg_temp.open_night(1), '42501', 'the risk manager turns rides on');
SELECT pg_temp.ask(1, format('ride_create_link(''a3420000-0000-0000-0000-000000000001'', ''a3424000-0000-0000-0000-000000000001'', ''rider'', ''Theta chat'', %L, 3, NULL)', pg_temp.h('link')));

-- ── Opening ──────────────────────────────────────────────────
CREATE FUNCTION pg_temp.opens(p_link text, p_code text, p_user int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.ask(99, format('SELECT event_title FROM ride_open(%L, %L, %L, %L)', pg_temp.h(p_link), pg_temp.h(p_code),
    CASE WHEN p_user IS NOT NULL THEN 'a3420000-0000-0000-0000-000000000001' END, 'a3420000-0000-0000-0001-' || lpad(p_user::text, 12, '0'))) $$;
SELECT is(pg_temp.opens('link', NULL, NULL), 'Formal', 'a link opens the event');
SELECT is(pg_temp.opens(NULL, 'code', NULL), 'Formal', 'so does the code');
SELECT is(pg_temp.opens(NULL, NULL, 3), 'Formal', 'and a member needs neither');
SELECT is(pg_temp.opens(NULL, NULL, 6), 'Formal', 'a suspended member who owes dues too');
SELECT is(pg_temp.opens(NULL, NULL, 5), 'null', 'another chapter''s member needs a link or the code');
SELECT is(pg_temp.opens('wrong', 'wrong', NULL), 'null', 'a wrong link or code opens nothing');
SELECT is((SELECT count(*) FROM ride_requests), 0::bigint, 'and opening never asks for a ride');

-- ── Asking: nobody is refused ────────────────────────────────
CREATE FUNCTION pg_temp.asks(p_token text, p_phone text, p_group int DEFAULT 1, p_user int DEFAULT NULL, p_link boolean DEFAULT false, p_for_other boolean DEFAULT false, p_lat numeric DEFAULT 30.61) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN length(a) = 36 THEN 'asked' ELSE a END FROM (SELECT pg_temp.ask(99, format('ride_request(''a3420000-0000-0000-0000-000000000001'', %L, %L, %L, %L, %L, %L, %s, %L, %s, -96.31)',
    CASE WHEN p_link THEN 'a3424000-0000-0000-0000-000000000001' END, 'a3420000-0000-0000-0001-' || lpad(p_user::text, 12, '0'), pg_temp.h(p_token), 'Rider ' || p_token, p_phone, p_for_other, p_group, 'Secret street ' || p_token, p_lat)) AS a) t $$;
SELECT is(pg_temp.asks('owes', '+15550100006', 1, 6), 'asked', 'a suspended member with overdue dues gets a ride');
SELECT is(pg_temp.asks('guest', '+15550100010', 1, NULL, true), 'asked', 'so does someone who isn''t on the full guest list');
SELECT is(pg_temp.asks('guest', '+15550100010', 1, NULL, true), 'asked', 'asking again after a lost answer');
SELECT is((SELECT count(*) FROM ride_requests), 2::bigint, 'finds the same ride');
SELECT is(pg_temp.asks('other phone', '+15550100010'), 'P0001', 'one open ride for each number');
SELECT is(pg_temp.asks('friend', '+15550100010', 1, NULL, false, true), 'P0001', 'also when a helper gives it');
SELECT is(pg_temp.asks('friend', NULL, 1, NULL, false, true), 'asked', 'but a friend can ask for someone without a phone');
SELECT is(pg_temp.asks('second friend', NULL, 1, NULL, false, true), 'asked', 'and for one more');
SELECT is(pg_temp.asks('no number', NULL), 'P0001', 'someone asking for themselves gives a number');
SELECT is(pg_temp.asks('guest', '+15550100010', 1, NULL, true, false, 30.62), 'RD409', 'the same key with another place is refused by name, never taken as the first');
SELECT is(pg_temp.asks('guest', '+15550100010', 2, NULL, true), 'RD409', 'or with more people');
SELECT is((SELECT group_size || ' ' || lat FROM ride_requests WHERE rider_name = 'Rider guest'), '1 30.61', 'and the first stays as it was');
DELETE FROM ride_requests WHERE rider_name = 'Rider second friend';
SELECT is(pg_temp.asks('big', '+15550100011', 2, NULL, true), 'asked', 'a link counts people, not requests');
SELECT is(pg_temp.asks('late', '+15550100012', 1, NULL, true), 'P0001', 'and stops at its limit');
SELECT is(pg_temp.asks('late', '+15550100012'), 'asked', 'after which the code still works');
SELECT is(length(pg_temp.ask(99, format('ride_request(''a3420000-0000-0000-0000-000000000001'', NULL, NULL, %L, ''No map'', ''+15550100015'', false, 1, ''Typed by hand'', NULL, NULL)', pg_temp.h('no map')))), 36, 'an address the map couldn''t find still gets a ride');
SELECT is(pg_temp.ask(n, format('ride_request(''a3420000-0000-0000-0000-000000000001'', NULL, NULL, %L, ''x'', NULL, false, 1, ''x'', 30, -96)', pg_temp.h('direct'))), '42501', 'only the server records a request: not person ' || n) FROM unnest(ARRAY[0, 1, 3]) AS n;

-- ── Nobody reads the tables ──────────────────────────────────
SELECT is(pg_temp.ask(n, 'SELECT count(*) FROM ' || t), '42501', 'person ' || n || ' can''t read ' || t) FROM unnest(ARRAY[0, 1, 2, 3, 5]) AS n, unnest(ARRAY['ride_requests', 'ride_drivers', 'ride_events', 'ride_links', 'ride_runs', 'ride_settings']) AS t;
SELECT is(pg_temp.ask(n, f), '42501', 'person ' || n || ' can''t call ' || split_part(f, '(', 1)) FROM unnest(ARRAY[0, 1, 2]) AS n,
  unnest(ARRAY['ride_dispatch_input(''a3420000-0000-0000-0000-000000000001'')', 'ride_reserve_run(''a3420000-0000-0000-0000-000000000001'', NULL, ''{}'', ''{}'')', 'ride_status(''x'')', 'ride_cancel(''x'')', 'ride_driver_for(NULL, ''x'')']) AS f;

-- ── Seats ────────────────────────────────────────────────────
INSERT INTO ride_drivers (id, event_id, user_id, token_hash, first_name, phone, car, seats, confirmed_at, approved_at, on_duty) VALUES
  ('a3421000-0000-0000-0000-000000000001', 'a3420000-0000-0000-0000-000000000001', 'a3420000-0000-0000-0001-000000000002', NULL, 'Dee', '+15550100020', 'Blue Civic', 3, now(), now(), true),
  ('a3421000-0000-0000-0000-000000000002', 'a3420000-0000-0000-0000-000000000001', NULL, pg_temp.h('outside'), 'Oz', '+15550100021', 'Van', 4, now(), NULL, true);
CREATE FUNCTION pg_temp.rid(p_token text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.ride_requests WHERE token_hash = pg_temp.h(p_token) $$;
CREATE FUNCTION pg_temp.reserve(p_driver int, p_tokens text[], p_passed text[] DEFAULT '{}') RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN length(a) = 36 THEN 'reserved' ELSE a END FROM (SELECT pg_temp.ask(99, format('ride_reserve_run(''a3420000-0000-0000-0000-000000000001'', %L, %L, %L)', 'a3421000-0000-0000-0000-00000000000' || p_driver,
    (SELECT array_agg(pg_temp.rid(t) ORDER BY n) FROM unnest(p_tokens) WITH ORDINALITY AS x(t, n)), (SELECT coalesce(array_agg(pg_temp.rid(t)), '{}') FROM unnest(p_passed) AS t))) AS a) t $$;
SELECT is(pg_temp.reserve(1, ARRAY['owes', 'guest', 'big']), 'null', 'four people don''t fit in three seats');
SELECT is(pg_temp.reserve(2, ARRAY['owes']), 'null', 'a driver nobody approved gets no riders');
SELECT is(pg_temp.reserve(1, ARRAY['guest', 'big'], ARRAY['owes']), 'reserved', 'three do');
SELECT is((SELECT times_passed FROM ride_requests WHERE id = pg_temp.rid('owes')), 1::smallint, 'and whoever was passed is counted');
SELECT is(pg_temp.reserve(1, ARRAY['owes']), 'null', 'a car on a run gets no second one');

-- ── The driver: one address, for the current stop ────────────
CREATE FUNCTION pg_temp.sees(n int, p_token text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.ask(n, format('ride_driver_view(''a3420000-0000-0000-0000-000000000001'', %L)', pg_temp.h(p_token))) $$;
CREATE FUNCTION pg_temp.step(n int, p_rider text, p_step text) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN length(a) = 36 THEN 'done' ELSE a END FROM (SELECT pg_temp.ask(n, format('ride_driver_step(''a3420000-0000-0000-0000-000000000001'', NULL, %L, %L)', pg_temp.rid(p_rider), p_step)) AS a) t $$;
CREATE FUNCTION pg_temp.secrets(p text) RETURNS text LANGUAGE sql AS $$ SELECT coalesce((SELECT string_agg(m[1], ', ' ORDER BY m[1]) FROM regexp_matches(p, 'Secret street (\w+)', 'g') m), 'none') $$;
SELECT is(pg_temp.sees(2)::jsonb ->> 'stage' || ' ' || pg_temp.secrets(pg_temp.sees(2)), 'to_pickup none', 'on the way to the pickup point the driver sees no address');
SELECT is(pg_temp.sees(n), 'null', who || ' sees no driver page') FROM (VALUES (1, 'the risk manager'), (3, 'another member'), (5, 'another chapter''s president')) AS p(n, who);
SELECT is(pg_temp.sees(0), '42501', 'nor does someone signed out');
SELECT is(pg_temp.step(3, 'guest', 'picked_up'), '42501', 'only the driver moves the run on');
SELECT is(pg_temp.step(2, 'guest', 'picked_up'), 'P0001', 'nobody is picked up before the car is there');
SELECT is(pg_temp.step(2, NULL, 'arrived') || pg_temp.step(2, NULL, 'arrived'), 'donedone', 'arrived, tapped twice');
SELECT is(pg_temp.step(2, 'guest', 'no_show'), 'P0001', 'five minutes to come out');
SELECT is(pg_temp.step(2, 'guest', 'picked_up') || pg_temp.step(2, 'big', 'picked_up'), 'donedone', 'both get in');
SELECT is(pg_temp.secrets(pg_temp.sees(2)), 'guest', 'now the driver sees the first stop''s address and no other');
SELECT is(pg_temp.step(2, 'big', 'dropped_off'), 'P0001', 'the stops go in order');
SELECT is(pg_temp.step(2, 'guest', 'dropped_off') || pg_temp.step(2, 'guest', 'dropped_off'), 'donedone', 'the first is home, tapped twice');
SELECT is((SELECT num_nonnulls(address, lat, lng) FROM ride_requests WHERE id = pg_temp.rid('guest')), 0, 'and their address is gone at once');
SELECT is(pg_temp.secrets(pg_temp.sees(2)), 'big', 'then the next stop');

-- ── A rider sees only their own ride ─────────────────────────
CREATE FUNCTION pg_temp.status(p_token text) RETURNS jsonb LANGUAGE sql AS $$ SELECT nullif(pg_temp.ask(99, format('ride_status(%L)', pg_temp.h(p_token))), 'null')::jsonb $$;
SELECT is(pg_temp.status('big') -> 'driver' ->> 'name' || ' ' || (pg_temp.status('big') -> 'driver' ->> 'phone'), 'Dee +15550100020', 'someone in the car sees their driver');
SELECT is(pg_temp.status('owes') -> 'driver', 'null'::jsonb, 'someone waiting sees no driver');
SELECT is(pg_temp.status('guest') -> 'driver', 'null'::jsonb, 'nor does someone who is home');
SELECT ok(pg_temp.status(t)::text !~ ('(Secret street|Rider) (?!' || t || ')') AND pg_temp.status(t)::text !~ '\+155501000(06|1)', t || ' gets nobody''s address, phone or name but their own') FROM unnest(ARRAY['owes', 'guest', 'big', 'friend']) AS t;
SELECT is(pg_temp.status('nobody'), NULL, 'a made-up token gets nothing');

-- ── No-show, back in line, cancelling ────────────────────────
SELECT pg_temp.step(2, 'big', 'dropped_off');
SELECT is(pg_temp.sees(2)::jsonb ->> 'stage', 'waiting', 'after the last stop the car is free');
SELECT pg_temp.reserve(1, ARRAY['owes', 'friend']), pg_temp.step(2, NULL, 'arrived');
UPDATE ride_requests SET arrived_at = now() - interval '6 minutes' WHERE status = 'arrived';
SELECT is(pg_temp.step(2, 'owes', 'no_show'), 'done', 'after five minutes the seat is given up');
SELECT is(pg_temp.ask(99, format('ride_rejoin(%L)', pg_temp.h('owes'))), 'waiting', 'and one tap puts them back in line');
SELECT is((SELECT address FROM ride_requests WHERE id = pg_temp.rid('owes')), 'Secret street owes', 'with the same address');
SELECT is(pg_temp.ask(99, format('ride_cancel(%L)', pg_temp.h('friend'))), 'cancelled', 'someone waiting by the car cancels');
SELECT is(pg_temp.sees(2)::jsonb ->> 'stage', 'waiting', 'and an empty car is free again');
SELECT is((SELECT address FROM ride_requests WHERE id = pg_temp.rid('friend')), NULL, 'cancelling forgets the address');

-- ── Officers ─────────────────────────────────────────────────
CREATE FUNCTION pg_temp.board(n int) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(n, 'ride_board(''a3420000-0000-0000-0000-000000000001'')') $$;
SELECT ok(pg_temp.board(1) ~ 'Rider owes' AND pg_temp.board(1) !~ '(Secret street|\+1555010000[6]|\+155501000(10|11|12))', 'the risk manager sees the line, without addresses or riders'' phones');
SELECT is(pg_temp.board(n), '42501', who || ' can''t open the board') FROM (VALUES (2, 'the driver'), (3, 'a member'), (4, 'a suspended risk manager'), (5, 'another chapter''s president'), (0, 'someone signed out')) AS p(n, who);
SELECT is(pg_temp.ask(1, format('ride_move_to_front(%L, '' '')', pg_temp.rid('late'))), 'P0001', 'moving someone to the front needs a reason');
SELECT isnt(pg_temp.ask(1, format('ride_move_to_front(%L, ''Feels unsafe'')', pg_temp.rid('late'))), 'P0001', 'with one it works');
SELECT is((SELECT front_reason || ' ' || right(front_by::text, 1) FROM ride_requests WHERE id = pg_temp.rid('late')), 'Feels unsafe 1', 'and is kept with who did it');
SELECT is(pg_temp.status('late') -> 'line' ->> 'riders_ahead', '0', 'so nobody is ahead of them');
SELECT is(pg_temp.ask(2, format('ride_move_to_front(%L, ''x'')', pg_temp.rid('owes'))), '42501', 'a driver can''t');

-- ── A driver whose account is deleted during the night ──────
INSERT INTO auth.users (id, email) VALUES ('a3420000-0000-0000-0001-000000000008', 'p342-8@test.local');
INSERT INTO org_members (org_id, user_id, role, status) VALUES ('a342aaaa-0000-0000-0000-000000000000', 'a3420000-0000-0000-0001-000000000008', 'general_member', 'active');
INSERT INTO ride_drivers (id, event_id, user_id, token_hash, first_name, car, seats, confirmed_at, approved_at, on_duty) VALUES
  ('a3421000-0000-0000-0000-000000000008', 'a3420000-0000-0000-0000-000000000001', 'a3420000-0000-0000-0001-000000000008', NULL, 'Gone', 'Bus', 12, now(), now(), true),
  ('a3421000-0000-0000-0000-000000000009', 'a3420000-0000-0000-0000-000000000001', NULL, pg_temp.h('outside nine'), 'Nia', 'Van', 5, now(), now(), true);
CREATE FUNCTION pg_temp.free() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(right(c ->> 'driver_id', 1), ' ' ORDER BY c ->> 'driver_id'), 'none') FROM jsonb_array_elements(ride_dispatch_input('a3420000-0000-0000-0000-000000000001') -> 'cars') c WHERE right(c ->> 'driver_id', 1) IN ('8', '9') $$;
CREATE FUNCTION pg_temp.most() RETURNS int LANGUAGE sql AS $$ SELECT most_seats FROM ride_open(NULL, pg_temp.h('code'), NULL, NULL) $$;
SELECT is(pg_temp.free() || ' ' || pg_temp.most(), '8 9 12', 'a member and an outside driver are both free');
DELETE FROM auth.users WHERE id = 'a3420000-0000-0000-0001-000000000008';
SELECT is((SELECT approved_at IS NOT NULL AND on_duty AND user_id IS NULL AND token_hash IS NULL FROM ride_drivers WHERE id = 'a3421000-0000-0000-0000-000000000008'), true, 'the member''s account is deleted while they are on duty');
SELECT is(pg_temp.free() || ' ' || pg_temp.most(), '9 5', 'their car isn''t listed any more, and its seats aren''t offered');
SELECT is(pg_temp.reserve(8, ARRAY['late']), 'null', 'nor given riders when it was chosen just before');
SELECT is(pg_temp.reserve(9, ARRAY['late']), 'reserved', 'the outside driver takes them');
SELECT ok(ride_driver_view('a3420000-0000-0000-0000-000000000001', pg_temp.h('outside nine')) ->> 'stage' = 'to_pickup', 'and can open that drive');
UPDATE ride_requests SET status = 'waiting', run_id = NULL, drop_order = NULL, assigned_at = NULL WHERE rider_name = 'Rider late';
DELETE FROM ride_runs WHERE driver_id = 'a3421000-0000-0000-0000-000000000009';
DELETE FROM ride_drivers WHERE id IN ('a3421000-0000-0000-0000-000000000008', 'a3421000-0000-0000-0000-000000000009');

-- ── Links and switches ───────────────────────────────────────
SELECT pg_temp.ask(1, 'ride_revoke_link(''a3424000-0000-0000-0000-000000000001'')');
SELECT is(pg_temp.opens('link', NULL, NULL), 'null', 'a link that was turned off opens nothing');
UPDATE events SET starts_at = now() - interval '9 hours', ends_at = now() - interval '3 hours' WHERE id = 'a3420000-0000-0000-0000-000000000001';
SELECT is(pg_temp.opens(NULL, 'code', NULL), 'null', 'nor does the code, two hours after the event');
SELECT is(pg_temp.status('late') ->> 'status', 'waiting', 'but whoever is still in line keeps their place');
SELECT is(pg_temp.reserve(1, ARRAY['late']), 'reserved', 'and is still driven home');
UPDATE organizations SET settings = '{}' WHERE id = 'a342aaaa-0000-0000-0000-000000000000';
SELECT is(pg_temp.board(1), '42501', 'with the chapter''s switch off, nothing answers: the board');
SELECT is(pg_temp.sees(2), 'null', 'the driver');
SELECT is(pg_temp.status('late'), NULL, 'or a rider');

SELECT * FROM finish();
ROLLBACK;
