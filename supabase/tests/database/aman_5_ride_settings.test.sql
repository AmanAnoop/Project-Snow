-- Safe Rides: the risk checklist ticks itself, and a chapter's own numbers (migration 350). Run with: supabase test db
-- People: 1 risk manager, 2 member who drives, 3 another member, 4 suspended risk manager, 5 another chapter's president, 6 suspended member, 0 signed out, 99 the server.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3500000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'p350-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a350aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A350ONE1', 'a350-one', '{"platform_modules": {"safe_rides": true}}'), ('a350bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A350TWO2', 'a350-two', '{"platform_modules": {"safe_rides": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3500000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a350aaaa', 'risk_manager', 'active'), (2, 'a350aaaa', 'general_member', 'active'), (3, 'a350aaaa', 'general_member', 'active'), (4, 'a350aaaa', 'risk_manager', 'suspended'), (5, 'a350bbbb', 'president', 'active'), (6, 'a350aaaa', 'general_member', 'suspended')) AS p(n, o, r, s);
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3500000-0000-0000-0000-000000000001', 'a350aaaa-0000-0000-0000-000000000000', 'Formal', now() + interval '1 day', now() + interval '1 day 4 hours');
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES ('a3500000-0000-0000-0000-000000000001', 'a350aaaa-0000-0000-0000-000000000000', 'House', 30.6, -96.3);

-- What person n gets back: the answer, 'null', or the refusal's code.
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF n <> 99 THEN PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3500000-0000-0000-0001-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true); END IF;
  EXECUTE 'SET LOCAL ROLE ' || CASE n WHEN 99 THEN 'service_role' WHEN 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  -- Ids and empty answers both mean it went through.
  RETURN CASE WHEN v IS NULL OR v = '' OR length(v) = 36 THEN 'done' ELSE v END;
END;
$$;
INSERT INTO risk_checklists (id, org_id, event_id, template_model, tier) VALUES ('a3506000-0000-0000-0000-000000000001', 'a350aaaa-0000-0000-0000-000000000000', 'a3500000-0000-0000-0000-000000000001', true, 'low');
INSERT INTO risk_checklist_items (checklist_id, org_id, section, section_title, key, label, required, proof_kind) SELECT 'a3506000-0000-0000-0000-000000000001', 'a350aaaa-0000-0000-0000-000000000000', 'alcohol', 'Alcohol', k, l, true, p
FROM (VALUES ('transportation', 'Safe rides home arranged', 'note'), ('emergency_plan', 'Emergency action plan', 'note')) AS v(k, l, p);
CREATE FUNCTION pg_temp.item(p_key text DEFAULT 'transportation') RETURNS text LANGUAGE sql AS $$ SELECT done || ' ' || coalesce(proof_note, 'empty') FROM public.risk_checklist_items WHERE key = p_key $$;
CREATE FUNCTION pg_temp.driver(p_action text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(1, format('ride_set_driver(''a3501000-0000-0000-0000-000000000001'', %L)', p_action)) $$;

-- ── The checklist ────────────────────────────────────────────
INSERT INTO ride_drivers (id, event_id, user_id, first_name, car, seats, confirmed_at) VALUES ('a3501000-0000-0000-0000-000000000001', 'a3500000-0000-0000-0000-000000000001', 'a3500000-0000-0000-0001-000000000002', 'Dee', 'Car', 4, now());
SELECT is(pg_temp.item(), 'false empty', 'rides without an approved driver don''t count');
SELECT is(pg_temp.driver('approve'), 'done', 'an officer approves a driver');
SELECT is(pg_temp.item(), 'true Safe Rides is on for this event, with an approved driver.', 'and the item is ticked');
SELECT is((SELECT right(completed_by::text, 1) FROM risk_checklist_items WHERE key = 'transportation'), '1', 'by whoever approved');
SELECT is(pg_temp.item('emergency_plan'), 'false empty', 'no other item is');
SELECT is((SELECT approved FROM risk_checklists WHERE id = 'a3506000-0000-0000-0000-000000000001'), false, 'and the checklist still needs its approval');
SELECT is(pg_temp.driver('end'), 'done', 'before the event the only driver stops');
SELECT is(pg_temp.item(), 'false empty', 'so it is open again');

UPDATE risk_checklist_items SET done = true, proof_note = 'Bus company, 555 0100' WHERE key = 'transportation';
UPDATE ride_drivers SET ended_at = NULL;
UPDATE ride_drivers SET ended_at = now();
SELECT is(pg_temp.item(), 'true Bus company, 555 0100', 'what an officer wrote stays');
UPDATE risk_checklist_items SET done = false WHERE key = 'transportation';
UPDATE ride_drivers SET ended_at = NULL;
SELECT is(pg_temp.item(), 'false Bus company, 555 0100', 'also when they unticked it');

UPDATE risk_checklist_items SET proof_note = NULL WHERE key = 'transportation';
SELECT ride_check_checklists();
SELECT is(pg_temp.item(), 'true Safe Rides is on for this event, with an approved driver.', 'the job catches up');
UPDATE organizations SET settings = '{}' WHERE id = 'a350aaaa-0000-0000-0000-000000000000';
SELECT ride_check_checklists();
SELECT is(pg_temp.item(), 'false empty', 'and opens it again when Safe Rides is turned off before the event');
UPDATE organizations SET settings = '{"platform_modules": {"safe_rides": true}}' WHERE id = 'a350aaaa-0000-0000-0000-000000000000';
UPDATE org_members SET status = 'inactive' WHERE user_id = 'a3500000-0000-0000-0001-000000000002';
SELECT ride_check_checklists();
SELECT is(pg_temp.item(), 'false empty', 'a driver who left the roster doesn''t count');
UPDATE org_members SET status = 'active' WHERE user_id = 'a3500000-0000-0000-0001-000000000002';
DELETE FROM risk_checklist_items WHERE key = 'transportation';
INSERT INTO risk_checklist_items (checklist_id, org_id, section, section_title, key, label, required, proof_kind) VALUES ('a3506000-0000-0000-0000-000000000001', 'a350aaaa-0000-0000-0000-000000000000', 'alcohol', 'Alcohol', 'transportation', 'Safe rides home arranged', true, 'note');
SELECT is(pg_temp.item(), 'true Safe Rides is on for this event, with an approved driver.', 'a checklist made later starts ticked');

DELETE FROM risk_checklist_items WHERE key = 'emergency_plan';
INSERT INTO risk_approvals (org_id, checklist_id, approval_role, approved_by) VALUES ('a350aaaa-0000-0000-0000-000000000000', 'a3506000-0000-0000-0000-000000000001', 'risk_manager', 'a3500000-0000-0000-0001-000000000001');
SELECT is((SELECT approved FROM risk_checklists WHERE id = 'a3506000-0000-0000-0000-000000000001'), true, 'the event is approved');
UPDATE events SET starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' WHERE id = 'a3500000-0000-0000-0000-000000000001';
SELECT is(pg_temp.driver('end'), 'done', 'during the event the last driver goes home');
SELECT is((SELECT approved FROM risk_checklists WHERE id = 'a3506000-0000-0000-0000-000000000001'), true, 'and the approval stays');

-- ── The chapter's numbers ────────────────────────────────────
CREATE FUNCTION pg_temp.saves(n int, p jsonb) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.ask(n, format('ride_save_settings(''a350aaaa-0000-0000-0000-000000000000'', %L)', p)) $$;
SELECT is(pg_temp.saves(n, '{"noShowMinutes": 7}'), '42501', who || ' can''t change them') FROM (VALUES (2, 'a member'), (4, 'a suspended risk manager'), (5, 'another chapter''s president'), (0, 'someone signed out')) AS p(n, who);
SELECT is(pg_temp.ask(n, 'ride_read_settings(''a350aaaa-0000-0000-0000-000000000000'')'), '42501', 'person ' || n || ' can''t read them') FROM unnest(ARRAY[0, 2, 4, 5]) AS n;
SELECT is(pg_temp.saves(1, '{"noShowMinutes": 7}')::jsonb, '{"noShowMinutes": 7}'::jsonb, 'an officer changes one');
SELECT is(pg_temp.saves(1, '{"longWaitMinutes": 30}')::jsonb, '{"noShowMinutes": 7, "longWaitMinutes": 30}'::jsonb, 'and another, and keeps the first');
SELECT is(pg_temp.saves(1, c), 'P0001', c::text || ' is refused') FROM unnest(ARRAY['{"noShowMinutes": 0}', '{"noShowMinutes": "7"}', '{"seats": 40}', '[]']::jsonb[]) AS c;
SELECT is(ride_event_settings('a3500000-0000-0000-0000-000000000001'), '{"noShowMinutes": 7, "longWaitMinutes": 30}'::jsonb, 'the night goes by them');
SELECT is(ride_last_call_now('a3500000-0000-0000-0000-000000000001'), false, 'three hours before the end it isn''t last call');
UPDATE events SET ends_at = now() + interval '40 minutes' WHERE id = 'a3500000-0000-0000-0000-000000000001';
SELECT is(ride_last_call_now('a3500000-0000-0000-0000-000000000001'), false, 'nor 40 minutes before, with the usual 30');
SELECT is(pg_temp.saves(1, '{"lastCallBeforeEndMinutes": 45}')::jsonb ->> 'lastCallBeforeEndMinutes', '45', 'the chapter wants 45');
SELECT is(ride_last_call_now('a3500000-0000-0000-0000-000000000001'), true, 'so it starts');
SELECT is(pg_temp.saves(1, '{"lastCallBeforeEndMinutes": 0}')::jsonb ->> 'lastCallBeforeEndMinutes', '0', 'or only at the end');
SELECT is(ride_last_call_now('a3500000-0000-0000-0000-000000000001'), false, 'then not yet');
UPDATE ride_events SET last_call_at = now() WHERE event_id = 'a3500000-0000-0000-0000-000000000001';
SELECT is(ride_last_call_now('a3500000-0000-0000-0000-000000000001'), true, 'unless an officer starts it');
SELECT is(pg_temp.saves(1, '{"driverPoints": 20}')::jsonb ->> 'driverPoints', '20', 'someone who manages points sets the points');
UPDATE org_members SET role = 'safety_officer' WHERE user_id = 'a3500000-0000-0000-0001-000000000003';
SELECT is(pg_temp.saves(3, '{"driverPoints": 500}'), '42501', 'someone who only runs rides doesn''t');
SELECT is(pg_temp.saves(3, '{"noShowMinutes": 6}')::jsonb ->> 'noShowMinutes', '6', 'but sets the rest');
SELECT is(pg_temp.ask(n, f), '42501', 'person ' || n || ' can''t call ' || split_part(f, '(', 1)) FROM unnest(ARRAY[0, 1, 2]) AS n, unnest(ARRAY['ride_tick_checklist(NULL)', 'ride_check_checklists()', 'ride_event_settings(NULL)', 'ride_last_call_now(NULL)']) AS f;

SELECT * FROM finish();
ROLLBACK;
