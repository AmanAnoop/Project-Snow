-- A chapter's private list for the door: it asks an officer, and never refuses (migration 365). Run with: supabase test db
-- 1 social chair (keeps the list), 2 member who brings guests, 3 helps with the list and the door for one night, 5 suspended social chair, 6 another chapter's social chair. 0 signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"party_door": true, "safe_rides": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3650000-0000-0000-0000-00000000000' || g)::uuid, 'p365-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) SELECT (o || '-0000-0000-0000-000000000000')::uuid, 'Chapter ' || o, 'fraternity', upper(o), o, '{"platform_modules": {"party_door": true, "safe_rides": true}}' FROM unnest(ARRAY['a365aaaa', 'a365bbbb']) o;
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 6 THEN 'a365bbbb-0000-0000-0000-000000000000' ELSE 'a365aaaa-0000-0000-0000-000000000000' END::uuid, ('a3650000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'social_chair', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (5, 'social_chair', 'suspended'), (6, 'social_chair', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES ('a3651000-0000-0000-0000-000000000002', 'a365aaaa-0000-0000-0000-000000000000', 'a3650000-0000-0000-0000-000000000002', 'Alex', 'alex@p365.test');
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3653000-0000-0000-0000-000000000001', 'a365aaaa-0000-0000-0000-000000000000', 'Mixer', now() - interval '1 hour', now() + interval '4 hours');
INSERT INTO event_guest_settings (event_id, org_id, guests_per_member) VALUES ('a3653000-0000-0000-0000-000000000001', 'a365aaaa-0000-0000-0000-000000000000', 20);
INSERT INTO event_access_grants (event_id, org_id, user_id, permission, granted_by, expires_at)
SELECT 'a3653000-0000-0000-0000-000000000001', 'a365aaaa-0000-0000-0000-000000000000', 'a3650000-0000-0000-0000-000000000003', p, 'a3650000-0000-0000-0000-000000000001', now() + interval '10 hours' FROM unnest(ARRAY['scan_tickets', 'manage_guest_lists']) p;

-- Runs one statement as person n: how many rows, or the refusal's code.
CREATE FUNCTION pg_temp.does(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3650000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS v_rows = ROW_COUNT; v := v_rows::text; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.answer(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a3650000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.block(p_name text, p_email text, p_phone text, p_days int DEFAULT 90, p_org text DEFAULT 'a365aaaa') RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO chapter_guest_blocks (org_id, name, email, phone, reason, review_on) VALUES (%L, %L, %L, %L, ''Private reason'', current_date + %s)', p_org || '-0000-0000-0000-000000000000', p_name, p_email, p_phone, p_days) $$;

-- ── Who keeps it ─────────────────────────────────────────────
SELECT is(pg_temp.does(1, pg_temp.block('Sam Jones', 'Sam@Guest.test', '(555) 010-0001')), '1', 'the social chair adds someone');
SELECT is(pg_temp.does(1, pg_temp.block('Old Entry', NULL, NULL)), '1', 'a name is enough');
SELECT is(pg_temp.does(n, pg_temp.block('X', NULL, NULL)), '42501', who || ' can''t') FROM (VALUES (2, 'a member'), (3, 'a one-night helper'), (5, 'a suspended social chair'), (6, 'another chapter''s social chair'), (0, 'someone signed out')) AS v(n, who);
SELECT is(pg_temp.does(1, pg_temp.block('X', NULL, NULL, d)), '23514', 'a review date ' || d || ' days away is refused') FROM unnest(ARRAY[-1, 400]) d;
SELECT is(pg_temp.does(1, 'INSERT INTO chapter_guest_blocks (org_id, name, reason) VALUES (''a365aaaa-0000-0000-0000-000000000000'', ''X'', ''Y'')'), '23502', 'and so is none');
SELECT is(pg_temp.does(1, 'INSERT INTO chapter_guest_blocks (org_id, name, reason, review_on) VALUES (''a365aaaa-0000-0000-0000-000000000000'', ''X'', ''  '', current_date + 9)'), '23514', 'a reason is needed');
SELECT is(pg_temp.does(n, 'SELECT * FROM chapter_guest_blocks'), a, who) FROM (VALUES (1, '2', 'the social chair reads it'), (2, '0', 'a member doesn''t'), (3, '0', 'nor a one-night helper with the list'), (5, '0', 'nor a suspended social chair'), (6, '0', 'nor another chapter'), (0, '42501', 'nor someone signed out')) AS v(n, a, who);
SELECT is(pg_temp.does(6, 'DELETE FROM chapter_guest_blocks'), '0', 'another chapter can''t remove any');

-- ── Adding a guest says nothing about it ─────────────────────
CREATE FUNCTION pg_temp.guest(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3654000-0000-0000-0000-00000000000' || n)::uuid $$;
SELECT is(pg_temp.does(2, format('INSERT INTO event_guests (id, event_id, guest_name, guest_email, guest_phone) VALUES (%L, ''a3653000-0000-0000-0000-000000000001'', %L, %L, %L)', pg_temp.guest(g), name, email, phone)), '1', 'a member adds ' || name || ' ' || g || ' as usual')
FROM (VALUES (1, 'sam  jones', NULL, NULL), (2, 'Another Name', 'sam@guest.test', NULL), (3, 'Third Name', NULL, '+1 555 010 0001'), (4, 'Sam Johnson', 'other@guest.test', '+15550100009'), (5, 'Old Entry', NULL, NULL)) AS v(g, name, email, phone);

-- ── At the door ──────────────────────────────────────────────
CREATE FUNCTION pg_temp.admit(n int, g int, p_note text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.answer(n, format('door_admit(''a3653000-0000-0000-0000-000000000001'', ''guest'', %L, gen_random_uuid(), NULL, %L) ->> ''result''', pg_temp.guest(g), p_note)) $$;
SELECT is(pg_temp.admit(3, 1), 'ask_officer', 'the same name asks an officer');
SELECT is(pg_temp.admit(3, 2), 'ask_officer', 'so does the same email');
SELECT is(pg_temp.admit(3, 3), 'ask_officer', 'and the same phone');
SELECT is(pg_temp.admit(3, 4), 'in', 'a name that is only close comes in');
SELECT is((SELECT count(*) FROM event_door_log WHERE action = 'refusal') || ' ' || (SELECT string_agg(status, ' ' ORDER BY id) FROM event_guests WHERE id IN (pg_temp.guest(1), pg_temp.guest(2), pg_temp.guest(3))), '0 invited invited invited', 'nobody was refused');
SELECT is(pg_temp.answer(n, format('(SELECT string_agg(matched_by || '': '' || reason, '', '') FROM guest_block_notes(''a3653000-0000-0000-0000-000000000001'', %L))', pg_temp.guest(g))), a, who)
FROM (VALUES (1, 1, 'name: Private reason', 'the officer sees why, and that it is only the name'), (1, 2, 'contact: Private reason', 'or that it is more'), (3, 1, NULL, 'the helper isn''t told'), (2, 1, NULL, 'nor the host'), (6, 1, NULL, 'nor another chapter')) AS v(n, g, a, who);
SELECT is(pg_temp.admit(1, 1, 'Different Sam'), 'in', 'the officer lets them in, with a note');
SELECT is(pg_temp.answer(3, 'door_walk_in(''a3653000-0000-0000-0000-000000000001'', ''SAM JONES'', gen_random_uuid()) ->> ''result'''), 'ask_officer', 'a walk-in with that name asks too');

ALTER TABLE chapter_guest_blocks DISABLE TRIGGER chapter_guest_blocks_stamp;
UPDATE chapter_guest_blocks SET review_on = current_date - 1 WHERE name = 'Old Entry';
ALTER TABLE chapter_guest_blocks ENABLE TRIGGER chapter_guest_blocks_stamp;
SELECT is(pg_temp.admit(3, 5), 'in', 'an entry past its review date no longer counts');

-- ── It is about this door, and nothing else ──────────────────
INSERT INTO ride_events (event_id, org_id, pickup_address, pickup_lat, pickup_lng) VALUES ('a3653000-0000-0000-0000-000000000001', 'a365aaaa-0000-0000-0000-000000000000', 'House', 30.6, -96.3);
SELECT ok(ride_request('a3653000-0000-0000-0000-000000000001', NULL, NULL, repeat('1', 64), 'Sam Jones', '+15550100001', false, 1, '1 Main', 30.61, -96.31) IS NOT NULL, 'someone on the list gets a Safe Ride like anyone else');
SELECT is((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prosrc ~ 'guest_block' AND p.proname !~ '^(guest_block_|door_admit$)'), 0::bigint, 'no other step reads the list');

-- ── Good standing, when it is there ──────────────────────────
CREATE OR REPLACE FUNCTION public.standing_blocks(p_org_id uuid, p_member_id uuid, p_action text) RETURNS boolean LANGUAGE sql AS $$ SELECT p_action = 'guest_list' AND p_member_id = 'a3651000-0000-0000-0000-000000000002' $$;
SELECT is(pg_temp.does(2, 'INSERT INTO event_guests (event_id, guest_name) VALUES (''a3653000-0000-0000-0000-000000000001'', ''Held'')'), '42501', 'a member who is held can''t add a guest');
SELECT is(pg_temp.does(1, 'INSERT INTO event_guests (event_id, guest_name, host_user_id) VALUES (''a3653000-0000-0000-0000-000000000001'', ''Added for them'', ''a3650000-0000-0000-0000-000000000002'')'), '1', 'an officer still can, for them');

SELECT * FROM finish();
ROLLBACK;
