-- A driver's access is one event's current stop, and it ends with the event (#311). Run with: supabase test db
-- Two nights in one chapter at the same time. 1 risk manager, 2 drives the Formal, 3 drives the Mixer. 0 signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3110000-0000-0000-0001-00000000000' || g)::uuid, 'p311-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a311aaaa-0000-0000-0000-000000000000', 'Two nights', 'fraternity', 'A311ONE1', 'a311-one', '{"platform_modules": {"safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'a311aaaa-0000-0000-0000-000000000000', ('a3110000-0000-0000-0001-00000000000' || n)::uuid, CASE n WHEN 1 THEN 'risk_manager' ELSE 'general_member' END, 'active' FROM generate_series(1, 3) n;
-- Everything about night n is made for driver n: the event, its pickup point, the car, the run, and two riders in the car.
CREATE FUNCTION pg_temp.id(kind int, n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a311' || kind || '000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.h(p text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(p::bytea), 'hex') $$;
INSERT INTO events (id, org_id, title, starts_at, ends_at)
SELECT pg_temp.id(1, n), 'a311aaaa-0000-0000-0000-000000000000', CASE n WHEN 2 THEN 'Formal' ELSE 'Mixer' END, now() - interval '1 hour', now() + interval '3 hours' FROM generate_series(2, 3) n;
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) SELECT pg_temp.id(1, n), 'a311aaaa-0000-0000-0000-000000000000', 'House ' || n, 30.6, -96.3 FROM generate_series(2, 3) n;
INSERT INTO ride_drivers (id, event_id, user_id, first_name, phone, car, seats, confirmed_at, approved_at, on_duty)
SELECT pg_temp.id(2, n), pg_temp.id(1, n), ('a3110000-0000-0000-0001-00000000000' || n)::uuid, 'Driver ' || n, '+1555010011' || n, 'Civic', 4, now(), now(), true FROM generate_series(2, 3) n;
INSERT INTO ride_runs (id, event_id, driver_id) SELECT pg_temp.id(3, n), pg_temp.id(1, n), pg_temp.id(2, n) FROM generate_series(2, 3) n;
INSERT INTO ride_requests (id, event_id, rider_name, phone, address, lat, lng, status, run_id, drop_order, group_size, picked_up_at)
SELECT ('a3114000-0000-0000-000' || stop || '-00000000000' || n)::uuid, pg_temp.id(1, n), 'Rider', '+1555010' || n || '00' || stop, 'Secret street ' || n || '-' || stop, 30.61, -96.31, 'picked_up', pg_temp.id(3, n), stop, 1, now()
FROM generate_series(2, 3) n, generate_series(1, 2) stop;

CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3110000-0000-0000-0001-00000000000' || n, 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN coalesce(v, 'null');
END;
$$;
-- The addresses driver n gets for the night of driver m.
CREATE FUNCTION pg_temp.addresses(n int, m int) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT string_agg(x[1], ', ') FROM regexp_matches(pg_temp.ask(n, format('ride_driver_view(%L, NULL)', pg_temp.id(1, m))), 'Secret street (\d-\d)', 'g') x), 'none') $$;

SELECT is(pg_temp.addresses(n, n), n || '-1', 'driver ' || n || ' sees the current stop of their own event, and not the next one') FROM generate_series(2, 3) n;
SELECT is(pg_temp.ask(n, format('ride_driver_view(%L, NULL)', pg_temp.id(1, 5 - n))), 'null', 'driver ' || n || ' gets nothing for the other event in their chapter') FROM generate_series(2, 3) n;
SELECT pg_temp.ask(2, format('ride_driver_step(%L, NULL, %L, ''dropped_off'')', pg_temp.id(1, m), 'a3114000-0000-0000-0001-000000000003')) FROM generate_series(2, 3) m;
SELECT is((SELECT status || ' ' || address FROM ride_requests WHERE id = 'a3114000-0000-0000-0001-000000000003'), 'picked_up Secret street 3-1', 'and can''t end a stop there, through either event');
SELECT is(pg_temp.ask(2, '(SELECT count(*) FROM ' || t || ')'), '42501', 'a driver can''t read ' || t || ' directly') FROM unnest(ARRAY['ride_requests', 'ride_runs', 'ride_drivers']) t;
SELECT is(pg_temp.ask(0, format('ride_driver_view(%L, NULL)', pg_temp.id(1, 2))), '42501', 'someone signed out gets nothing');

-- ── The event is over ────────────────────────────────────────
UPDATE events SET starts_at = now() - interval '28 hours', ends_at = now() - interval '24 hours' WHERE id = pg_temp.id(1, 2);
SELECT ride_clean_up();
SELECT is(pg_temp.addresses(2, 2), 'none', 'when the event is over the driver sees no address');
SELECT is(pg_temp.ask(2, format('ride_driver_view(%L, NULL)', pg_temp.id(1, 2)))::jsonb ->> 'stage', 'not_ready', 'and their access has ended');
SELECT is(pg_temp.ask(2, format('ride_driver_duty(%L, NULL, ''on'')', pg_temp.id(1, 2))), '42501', 'they can''t start again');
SELECT is(pg_temp.addresses(3, 3), '3-1', 'the other night goes on');

SELECT * FROM finish();
ROLLBACK;
