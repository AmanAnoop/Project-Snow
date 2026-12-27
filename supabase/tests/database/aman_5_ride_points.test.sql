-- Safe Rides: points for driving, and an event's summary (migration 348). Run with: supabase test db
-- People: 1 risk manager, 2 member who drives, 3 another member, 4 suspended risk manager, 5 another chapter's president, 6 suspended member, 0 signed out, 99 the server.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3480000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'p348-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a348aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A348ONE1', 'a348-one', '{"platform_modules": {"safe_rides": true}}'), ('a348bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A348TWO2', 'a348-two', '{"platform_modules": {"safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3480000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a348aaaa', 'risk_manager', 'active'), (2, 'a348aaaa', 'general_member', 'active'), (3, 'a348aaaa', 'general_member', 'active'), (4, 'a348aaaa', 'risk_manager', 'suspended'), (5, 'a348bbbb', 'president', 'active'), (6, 'a348aaaa', 'general_member', 'suspended')) AS p(n, o, r, s);
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3480000-0000-0000-0000-000000000001', 'a348aaaa-0000-0000-0000-000000000000', 'Formal', now() - interval '1 hour', now() + interval '3 hours');
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES ('a3480000-0000-0000-0000-000000000001', 'a348aaaa-0000-0000-0000-000000000000', 'House', 30.6, -96.3);

-- What person n gets back: the answer, 'null', or the refusal's code.
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF n <> 99 THEN PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3480000-0000-0000-0001-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true); END IF;
  EXECUTE 'SET LOCAL ROLE ' || CASE n WHEN 99 THEN 'service_role' WHEN 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  -- Ids and empty answers both mean it went through.
  RETURN CASE WHEN v IS NULL OR v = '' OR length(v) = 36 THEN 'done' ELSE v END;
END;
$$;
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) SELECT ('a3483000-0000-0000-0000-00000000000' || n)::uuid, 'a348aaaa-0000-0000-0000-000000000000', ('a3480000-0000-0000-0001-00000000000' || n)::uuid, 'Member ' || n, 'm' || n || '@p348.test' FROM unnest(ARRAY[1, 2, 3]) AS n;
-- 2 drove someone home and stopped early, 3 was approved and never went, 1 was ready to the end, and someone from another group drove too.
INSERT INTO ride_drivers (id, event_id, user_id, token_hash, first_name, car, seats, confirmed_at, approved_at, on_duty, ended_at) VALUES
  ('a3481000-0000-0000-0000-000000000001', 'a3480000-0000-0000-0000-000000000001', 'a3480000-0000-0000-0001-000000000001', NULL, 'One', 'Car', 4, now(), now(), true, NULL),
  ('a3481000-0000-0000-0000-000000000002', 'a3480000-0000-0000-0000-000000000001', 'a3480000-0000-0000-0001-000000000002', NULL, 'Two', 'Car', 4, now(), now(), false, NULL),
  ('a3481000-0000-0000-0000-000000000003', 'a3480000-0000-0000-0000-000000000001', 'a3480000-0000-0000-0001-000000000003', NULL, 'Three', 'Car', 4, now(), now(), false, NULL),
  ('a3481000-0000-0000-0000-000000000004', 'a3480000-0000-0000-0000-000000000001', NULL, repeat('c', 64), 'Oz', 'Car', 4, now(), now(), true, NULL);
INSERT INTO ride_runs (id, event_id, driver_id, finished_at) VALUES ('a3485000-0000-0000-0000-000000000001', 'a3480000-0000-0000-0000-000000000001', 'a3481000-0000-0000-0000-000000000002', now());
INSERT INTO ride_requests (event_id, rider_name, address, status, run_id, drop_order) VALUES ('a3480000-0000-0000-0000-000000000001', 'Sam', 'Street', 'dropped_off', 'a3485000-0000-0000-0000-000000000001', 1);
CREATE FUNCTION pg_temp.points() RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(p.full_name || ' ' || e.points, ', ' ORDER BY p.full_name), 'none') FROM public.member_point_entries e JOIN public.member_profiles p ON p.id = e.member_id WHERE e.org_id = 'a348aaaa-0000-0000-0000-000000000000' $$;

CREATE FUNCTION pg_temp.summary(n int) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(n, 'ride_summary(''a3480000-0000-0000-0000-000000000001'')') $$;
SELECT is(pg_temp.summary(1)::jsonb, '{"on": true, "drivers": 4, "arranged": true, "manage": true}'::jsonb, 'an officer sees that rides are arranged');
SELECT is(pg_temp.summary(3)::jsonb, '{"on": true, "drivers": 4, "arranged": true, "manage": false}'::jsonb, 'a member too');
SELECT is(pg_temp.summary(n), a, who) FROM (VALUES (4, 'done', 'a suspended officer gets nothing'), (5, 'done', 'nor another chapter'), (0, '42501', 'nor someone signed out')) AS p(n, a, who);

SELECT is(pg_temp.ask(n, '(SELECT count(*) FROM ride_duty)'), '42501', 'person ' || n || ' can''t read who was on duty') FROM unnest(ARRAY[0, 1, 2]) AS n;
SELECT is(pg_temp.ask(n, 'ride_award_points()'), '42501', 'person ' || n || ' can''t give points') FROM unnest(ARRAY[0, 1, 2]) AS n;
SELECT ride_award_points();
SELECT is(pg_temp.points(), 'none', 'no points while the event is on');
UPDATE events SET starts_at = now() - interval '7 hours', ends_at = now() - interval '3 hours' WHERE id = 'a3480000-0000-0000-0000-000000000001';
UPDATE ride_duty SET started_at = now() - interval '6 hours';
-- Right after the event 1 goes home, and 3 comes on when it is all over.
UPDATE ride_drivers SET on_duty = false WHERE first_name = 'One';
UPDATE ride_drivers SET on_duty = true WHERE first_name = 'Three';
SELECT is((SELECT count(*) || ' ' || count(ended_at) FROM ride_duty), '3 1', 'each time on duty is written down');
SELECT ride_award_points();
SELECT ride_award_points();
SELECT is(pg_temp.points(), 'Member 1 10, Member 2 10', 'whoever was on duty at the end, or drove someone home, gets points once: not whoever came on after it');
SELECT is((SELECT count(*) FROM member_point_entries WHERE event_id = 'a3480000-0000-0000-0000-000000000001'), 0::bigint, 'and can still get check-in points for the event');

-- Nobody said that the rider of 2 got home.
DELETE FROM member_point_entries WHERE org_id = 'a348aaaa-0000-0000-0000-000000000000';
UPDATE ride_requests SET status = 'unfinished';
SELECT ride_award_points();
SELECT is(pg_temp.points(), 'Member 1 10', 'without a confirmed drop-off there are no points for driving');
UPDATE ride_requests SET status = 'dropped_off';
UPDATE ride_duty SET ended_at = now() - interval '4 hours' WHERE driver_id = 'a3481000-0000-0000-0000-000000000001';
DELETE FROM member_point_entries WHERE org_id = 'a348aaaa-0000-0000-0000-000000000000';
SELECT ride_award_points();
SELECT is(pg_temp.points(), 'Member 2 10', 'nor for someone who went home an hour before the end');
UPDATE ride_duty SET ended_at = now() WHERE driver_id = 'a3481000-0000-0000-0000-000000000001';

DELETE FROM member_point_entries WHERE org_id = 'a348aaaa-0000-0000-0000-000000000000';
INSERT INTO ride_settings (org_id, options) VALUES ('a348aaaa-0000-0000-0000-000000000000', '{"driverPoints": 25}');
SELECT ride_award_points();
SELECT is(pg_temp.points(), 'Member 1 25, Member 2 25', 'the chapter picks how many');
DELETE FROM member_point_entries WHERE org_id = 'a348aaaa-0000-0000-0000-000000000000';
UPDATE ride_settings SET options = '{"driverPoints": 0}' WHERE org_id = 'a348aaaa-0000-0000-0000-000000000000';
SELECT ride_award_points();
SELECT is(pg_temp.points(), 'none', 'or none');
UPDATE ride_settings SET options = '{"driverPoints": "lots"}' WHERE org_id = 'a348aaaa-0000-0000-0000-000000000000';
UPDATE organizations SET settings = '{}' WHERE id = 'a348aaaa-0000-0000-0000-000000000000';
SELECT ride_award_points();
SELECT is(pg_temp.points(), 'none', 'with the switch off nobody gets points');

SELECT * FROM finish();
ROLLBACK;
