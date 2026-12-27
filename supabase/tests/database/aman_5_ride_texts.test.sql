-- Safe Rides: texts, group totals and outside drivers (migration 346). Run with: supabase test db
-- People: 1 risk manager, 2 member who drives, 3 another member, 4 suspended risk manager, 5 another chapter's president, 6 suspended member, 0 signed out, 99 the server.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3460000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'p346-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a346aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A346ONE1', 'a346-one', '{"platform_modules": {"safe_rides": true}}'), ('a346bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A346TWO2', 'a346-two', '{"platform_modules": {"safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3460000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a346aaaa', 'risk_manager', 'active'), (2, 'a346aaaa', 'general_member', 'active'), (3, 'a346aaaa', 'general_member', 'active'), (4, 'a346aaaa', 'risk_manager', 'suspended'), (5, 'a346bbbb', 'president', 'active'), (6, 'a346aaaa', 'general_member', 'suspended')) AS p(n, o, r, s);
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3460000-0000-0000-0000-000000000001', 'a346aaaa-0000-0000-0000-000000000000', 'Formal', now() - interval '1 hour', now() + interval '3 hours');
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES ('a3460000-0000-0000-0000-000000000001', 'a346aaaa-0000-0000-0000-000000000000', 'House', 30.6, -96.3);

-- What person n gets back: the answer, 'null', or the refusal's code.
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF n <> 99 THEN PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3460000-0000-0000-0001-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true); END IF;
  EXECUTE 'SET LOCAL ROLE ' || CASE n WHEN 99 THEN 'service_role' WHEN 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  -- Ids and empty answers both mean it went through.
  RETURN CASE WHEN v IS NULL OR v = '' OR length(v) = 36 THEN 'done' ELSE v END;
END;
$$;
INSERT INTO ride_drivers (id, event_id, user_id, first_name, car, seats, confirmed_at, approved_at, on_duty) VALUES ('a3461000-0000-0000-0000-000000000001', 'a3460000-0000-0000-0000-000000000001', 'a3460000-0000-0000-0001-000000000002', 'Dee', 'Blue Civic', 4, now(), now(), true);
INSERT INTO ride_requests (id, event_id, rider_name, address, lat, lng, token_hash) SELECT ('a3462000-0000-0000-0000-00000000000' || n)::uuid, 'a3460000-0000-0000-0000-000000000001', 'Rider ' || n, 'Street ' || n, 30.61, -96.31, encode(sha256(('ride ' || n)::bytea), 'hex') FROM generate_series(1, 3) n;
CREATE FUNCTION pg_temp.h(p text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(p::bytea), 'hex') $$;
CREATE FUNCTION pg_temp.texts() RETURNS text LANGUAGE sql AS $$ SELECT coalesce(string_agg(rider_name || ' ' || status || ' ' || driver_name, ', ' ORDER BY rider_name), 'none') FROM public.ride_take_texts('a3460000-0000-0000-0000-000000000001') $$;
UPDATE ride_requests SET phone = '+1555010001' || right(rider_name, 1) WHERE rider_name <> 'Rider 3';

-- ── Texts ────────────────────────────────────────────────────
SELECT is(pg_temp.texts(), 'none', 'someone in line gets no text');
SELECT isnt(ride_reserve_run('a3460000-0000-0000-0000-000000000001', 'a3461000-0000-0000-0000-000000000001', ARRAY['a3462000-0000-0000-0000-000000000001', 'a3462000-0000-0000-0000-000000000003']::uuid[], '{}'), NULL, 'two get a car');
SELECT is(pg_temp.texts(), 'Rider 1 assigned Dee', 'whoever gave a phone hears about their own car');
SELECT is(pg_temp.texts(), 'none', 'once');
UPDATE ride_requests SET status = 'arrived', arrived_at = now() WHERE status = 'assigned';
SELECT is(pg_temp.texts(), 'Rider 1 arrived Dee', 'then that it is here');
SELECT ride_release_driver('a3461000-0000-0000-0000-000000000001');
SELECT is(pg_temp.texts(), 'none', 'back in line there is nothing to say');
SELECT isnt(ride_reserve_run('a3460000-0000-0000-0000-000000000001', 'a3461000-0000-0000-0000-000000000001', ARRAY['a3462000-0000-0000-0000-000000000001']::uuid[], '{}'), NULL, 'the next car comes');
SELECT is(pg_temp.texts(), 'Rider 1 assigned Dee', 'and they hear about that one too');

-- ── A group's totals ─────────────────────────────────────────
INSERT INTO ride_links (id, event_id, kind, label, token_hash, counts_link_id) VALUES
  ('a3464000-0000-0000-0000-000000000001', 'a3460000-0000-0000-0000-000000000001', 'rider', 'Theta', pg_temp.h('riders'), NULL),
  ('a3464000-0000-0000-0000-000000000002', 'a3460000-0000-0000-0000-000000000001', 'group', 'Theta', pg_temp.h('totals'), 'a3464000-0000-0000-0000-000000000001'),
  ('a3464000-0000-0000-0000-000000000003', 'a3460000-0000-0000-0000-000000000001', 'driver', 'Theta', pg_temp.h('drivers'), NULL);
UPDATE ride_requests SET link_id = 'a3464000-0000-0000-0000-000000000001', group_size = 2 WHERE rider_name IN ('Rider 1', 'Rider 2');
SELECT is(ride_group_totals(pg_temp.h('totals')), '{"waiting": 2, "on_the_way": 2, "home": 0}'::jsonb, 'a contact sees three numbers, and nothing else');
SELECT ok(ride_group_totals(pg_temp.h('totals'))::text !~ '(Rider|Street|555|Dee|Civic)', 'no name, address, phone or car');
SELECT is(ride_group_totals(pg_temp.h(t)), NULL, 'the ' || t || ' link shows no totals') FROM unnest(ARRAY['riders', 'drivers', 'made up']) AS t;

UPDATE events SET starts_at = now() - interval '5 hours', ends_at = now() - interval '1 hour 59 minutes' WHERE id = 'a3460000-0000-0000-0000-000000000001';
SELECT ok(ride_group_totals(pg_temp.h('totals')) IS NOT NULL, 'the page works until two hours after the event');
UPDATE events SET ends_at = now() - interval '2 hours 1 minute' WHERE id = 'a3460000-0000-0000-0000-000000000001';
SELECT is(ride_group_totals(pg_temp.h('totals')), NULL, 'and not after');
UPDATE events SET starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' WHERE id = 'a3460000-0000-0000-0000-000000000001';

-- ── Outside drivers ──────────────────────────────────────────
CREATE FUNCTION pg_temp.joins(p_link text, p_phone text DEFAULT 'oz', p_sure boolean DEFAULT true) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.ask(99, format('ride_driver_join(%L, %L, ''Oz'', ''+15550100021'', ''Van'', 4, %L)', pg_temp.h(p_link), pg_temp.h(p_phone), p_sure)) $$;
SELECT is(pg_temp.joins(t), 'P0001', 'the ' || t || ' link is no way in for a driver') FROM unnest(ARRAY['riders', 'totals', 'made up']) AS t;
SELECT is(pg_temp.joins('drivers', 'oz', false), 'P0001', 'they confirm that they are sober, licensed and insured');
SELECT is(pg_temp.joins('drivers'), 'done', 'someone from another group offers to drive');
SELECT is(pg_temp.joins('drivers'), 'done', 'sent twice');
SELECT is((SELECT count(*) FROM ride_drivers WHERE first_name = 'Oz'), 1::bigint, 'is one driver');
SELECT is(pg_temp.ask(99, format('ride_driver_duty(NULL, %L, ''on'')', pg_temp.h('oz'))), '42501', 'who doesn''t drive before an officer says yes');
SELECT is(pg_temp.ask(1, format('ride_set_driver(%L, ''approve'')', (SELECT id FROM ride_drivers WHERE first_name = 'Oz'))), 'done', 'the officer says yes');
SELECT is(pg_temp.ask(99, format('ride_driver_duty(NULL, %L, ''on'')', pg_temp.h('oz'))), 'done', 'then they start');
SELECT is(pg_temp.ask(1, format('ride_set_driver(%L, ''end'')', (SELECT id FROM ride_drivers WHERE first_name = 'Oz'))), 'done', 'the officer stops them');
SELECT is(pg_temp.joins('drivers'), '42501', 'and the same phone can''t come back by itself');
INSERT INTO ride_drivers (event_id, link_id, first_name, car, seats, confirmed_at) SELECT 'a3460000-0000-0000-0000-000000000001', 'a3464000-0000-0000-0000-000000000003', 'D' || g, 'Car', 4, now() FROM generate_series(1, 20) g;
SELECT is(pg_temp.joins('drivers', 'one more'), 'P0001', 'a link that got around stops at twenty waiting');
SELECT pg_temp.ask(1, 'ride_revoke_link(''a3464000-0000-0000-0000-000000000003'')');
UPDATE ride_drivers SET ended_at = now() WHERE first_name LIKE 'D_';
SELECT is(pg_temp.joins('drivers', 'late'), 'P0001', 'a link that was turned off lets nobody in');

SELECT is(pg_temp.ask(n, f), '42501', 'person ' || n || ' can''t call ' || split_part(f, '(', 1)) FROM unnest(ARRAY[0, 1, 2]) AS n,
  unnest(ARRAY['SELECT count(*) FROM ride_take_texts(''a3460000-0000-0000-0000-000000000001'')', 'ride_group_totals(''x'')', 'ride_driver_join(''x'', ''x'', ''x'', NULL, ''x'', 1, true)']) AS f;
UPDATE organizations SET settings = '{}' WHERE id = 'a346aaaa-0000-0000-0000-000000000000';
SELECT is(ride_group_totals(pg_temp.h('totals')), NULL, 'with the switch off there are no totals');
SELECT is(pg_temp.texts(), 'none', 'and no texts');

SELECT * FROM finish();
ROLLBACK;
