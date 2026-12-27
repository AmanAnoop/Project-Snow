-- One locked way through the party door (migration 364). Run with: supabase test db
-- 1 social chair (keeps the list), 2 member and host, 3 helper who scans for one night, 4 plain member, 5 suspended social chair, 6 another chapter's owner. 0 signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── 150 people through four phones at once ───────────────────
-- On real connections. Local and CI databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=20s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a364_1', 'a364_2', 'a364_3', 'a364_4']) AS c;
CREATE TEMP TABLE before AS SELECT value FROM platform_settings WHERE key = 'feature_flags';
CREATE TEMP TABLE cleanup AS SELECT 'DELETE FROM public.organizations WHERE id = ''a364cccc-0000-0000-0000-000000000000''; UPDATE public.platform_settings SET value = '
  || quote_literal((SELECT value FROM before)) || '::jsonb WHERE key = ''feature_flags'''::text AS sql;
SELECT extensions.dblink_exec('a364_1', $$
  UPDATE public.platform_settings SET value = value || '{"party_door": true}' WHERE key = 'feature_flags';
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug, settings) VALUES ('a364cccc-0000-0000-0000-000000000000', 'Full house 364', 'fraternity', 'A364CCC3', 'a364-three', '{"platform_modules": {"party_door": true}}');
  INSERT INTO public.events (id, org_id, title, starts_at, ends_at) VALUES ('a3643000-0000-0000-0000-000000000099', 'a364cccc-0000-0000-0000-000000000000', 'Mixer', now() - interval '1 hour', now() + interval '4 hours');
  INSERT INTO public.event_guest_settings (event_id, org_id, capacity) VALUES ('a3643000-0000-0000-0000-000000000099', 'a364cccc-0000-0000-0000-000000000000', 140);
  INSERT INTO public.member_profiles (id, org_id, full_name, email) SELECT ('a3641000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, 'a364cccc-0000-0000-0000-000000000000', 'Member ' || n, 'm' || n || '@p364.test' FROM generate_series(1, 60) n;
  INSERT INTO public.event_guests (id, event_id, guest_name) SELECT ('a3641000-0000-0000-0002-' || lpad(n::text, 12, '0'))::uuid, 'a3643000-0000-0000-0000-000000000099', 'Guest ' || n FROM generate_series(1, 60) n;
  INSERT INTO public.pnm_leads (id, org_id, full_name) SELECT ('a3641000-0000-0000-0003-' || lpad(n::text, 12, '0'))::uuid, 'a364cccc-0000-0000-0000-000000000000', 'Recruit ' || n FROM generate_series(1, 30) n;
  INSERT INTO public.event_pnm_invites (id, event_id, org_id, pnm_id) SELECT ('a3641000-0000-0000-0004-' || lpad(n::text, 12, '0'))::uuid, 'a3643000-0000-0000-0000-000000000099', 'a364cccc-0000-0000-0000-000000000000', ('a3641000-0000-0000-0003-' || lpad(n::text, 12, '0'))::uuid FROM generate_series(1, 30) n;
$$);
-- Each phone tries all 150, in its own order, saving after each one like real taps do.
CREATE TEMP TABLE crowd AS SELECT format($$
DO $do$ DECLARE p record; BEGIN
  FOR p IN SELECT * FROM (
    SELECT 'member' AS kind, m.id FROM public.member_profiles m WHERE m.org_id = 'a364cccc-0000-0000-0000-000000000000'
    UNION ALL SELECT 'guest', g.id FROM public.event_guests g WHERE g.event_id = 'a3643000-0000-0000-0000-000000000099'
    UNION ALL SELECT 'recruit', i.id FROM public.event_pnm_invites i WHERE i.event_id = 'a3643000-0000-0000-0000-000000000099') x ORDER BY md5(x.id::text || '%s')
  LOOP
    PERFORM public.%%s;
    COMMIT;
  END LOOP;
END $do$ $$, phone) AS sql, phone FROM generate_series(1, 4) phone;
CREATE FUNCTION pg_temp.everyone(p_call text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM extensions.dblink_send_query('a364_' || phone, format(sql, p_call)) FROM crowd;
  FOR i IN 1..4 LOOP
    PERFORM * FROM extensions.dblink_get_result('a364_' || i) AS t(r text);
    PERFORM * FROM extensions.dblink_get_result('a364_' || i) AS t(r text);
  END LOOP;
END;
$$;
CREATE TEMP VIEW tally AS SELECT
  count(*) FILTER (WHERE action = 'entry') AS entries, count(*) FILTER (WHERE action = 'exit') AS exits,
  count(DISTINCT coalesce(guest_id, member_id, invite_id)) FILTER (WHERE action = 'entry') AS people
FROM event_door_log WHERE event_id = 'a3643000-0000-0000-0000-000000000099';
CREATE TEMP VIEW inside AS SELECT (event_occupancy('a3643000-0000-0000-0000-000000000099') ->> 'inside')::bigint AS n;

SELECT pg_temp.everyone('door_admit(''a3643000-0000-0000-0000-000000000099'', p.kind, p.id, gen_random_uuid())');
SELECT is((SELECT entries || ' entries, ' || people || ' people' FROM tally), '140 entries, 140 people', 'four phones try 150 people: 140 come in, each once, and then it is full');
SELECT is((SELECT n FROM inside), 140::bigint, 'the count is what the log says');
SELECT is((SELECT (o ->> 'members')::int + (o ->> 'guests')::int + (o ->> 'recruits')::int FROM event_occupancy('a3643000-0000-0000-0000-000000000099') o), 140, 'members, guests and recruits add up to it');

SELECT pg_temp.everyone('door_leave(''a3643000-0000-0000-0000-000000000099'', p.kind, p.id, gen_random_uuid())');
SELECT is((SELECT exits FROM tally), 140::bigint, 'all four send everyone home: each leaves once');
SELECT is((SELECT n FROM inside), 0::bigint, 'and nobody is inside');
SELECT pg_temp.everyone('door_admit(''a3643000-0000-0000-0000-000000000099'', p.kind, p.id, gen_random_uuid())');
SELECT is((SELECT (entries - exits) || ' ' || n FROM tally, inside), '140 140', 'coming back in, entries less exits is still the count');
SELECT extensions.dblink_exec('a364_1', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM event_door_log), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect('a364_' || i) FROM generate_series(1, 4) i;

-- ── One night ────────────────────────────────────────────────
UPDATE platform_settings SET value = value || '{"party_door": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3640000-0000-0000-0000-00000000000' || g)::uuid, 'p364-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a364aaaa-0000-0000-0000-000000000000', 'Chapter 364', 'fraternity', 'A364ONE1', 'a364-one', '{"platform_modules": {"party_door": true}}'), ('a364bbbb-0000-0000-0000-000000000000', 'Other 364', 'fraternity', 'A364TWO2', 'a364-two', '{"platform_modules": {"party_door": true}}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 6 THEN 'a364bbbb-0000-0000-0000-000000000000' ELSE 'a364aaaa-0000-0000-0000-000000000000' END::uuid, ('a3640000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'social_chair', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (4, 'general_member', 'active'), (5, 'social_chair', 'suspended'), (6, 'owner', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES ('a3641000-0000-0000-0000-000000000002', 'a364aaaa-0000-0000-0000-000000000000', 'a3640000-0000-0000-0000-000000000002', 'Alex Host', 'alex@p364.test'), ('a3641000-0000-0000-0000-000000000004', 'a364aaaa-0000-0000-0000-000000000000', 'a3640000-0000-0000-0000-000000000004', 'Blake', 'blake@p364.test');
CREATE FUNCTION pg_temp.ev(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3643000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.guest(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3644000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.key(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3645000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
INSERT INTO events (id, org_id, title, starts_at, ends_at) SELECT pg_temp.ev(n), 'a364aaaa-0000-0000-0000-000000000000', 'Mixer ' || n, now() - interval '1 hour', now() + interval '4 hours' FROM generate_series(1, 2) n;
INSERT INTO event_guest_settings (event_id, org_id, capacity, host_inside_first) VALUES (pg_temp.ev(1), 'a364aaaa-0000-0000-0000-000000000000', 3, true);
INSERT INTO event_guests (id, event_id, guest_name, host_user_id, pass_token_hash) SELECT pg_temp.guest(n), pg_temp.ev(CASE WHEN n = 5 THEN 2 ELSE 1 END), 'Guest ' || n, CASE WHEN n <= 2 THEN 'a3640000-0000-0000-0000-000000000002'::uuid END, repeat(n::text, 64) FROM generate_series(1, 5) n;
INSERT INTO event_rsvps (id, event_id, guest_name, status, checked_in, checked_in_at) VALUES ('a3646000-0000-0000-0000-000000000001', pg_temp.ev(1), 'Earlier walk-in', 'going', true, now());
INSERT INTO event_access_grants (event_id, org_id, user_id, permission, granted_by, expires_at) VALUES (pg_temp.ev(1), 'a364aaaa-0000-0000-0000-000000000000', 'a3640000-0000-0000-0000-000000000003', 'scan_tickets', 'a3640000-0000-0000-0000-000000000001', now() + interval '10 hours');

CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3640000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT to_jsonb(' || p_sql || ')' INTO v; EXCEPTION WHEN OTHERS THEN v := jsonb_build_object('result', SQLSTATE); END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
-- What person n gets for a step on event 1: "result inside".
CREATE FUNCTION pg_temp.step(n int, p_sql text) RETURNS text LANGUAGE sql AS $$ SELECT concat_ws(' ', a ->> 'result', a ->> 'inside') FROM pg_temp.ask(n, p_sql) a $$;
CREATE FUNCTION pg_temp.admit(n int, p_kind text, p_target uuid, p_key int, p_override text DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.step(n, format('door_admit(%L, %L, %L, %L, NULL, %L)', pg_temp.ev(1), p_kind, p_target, pg_temp.key(p_key), p_override)) $$;
CREATE FUNCTION pg_temp.pass(n int, g int, p_key int, p_event int DEFAULT 1) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.step(n, format('door_admit(%L, ''pass'', NULL, %L, %L)', pg_temp.ev(p_event), pg_temp.key(p_key), repeat(g::text, 64))) $$;

SELECT is(pg_temp.admit(n, 'member', 'a3641000-0000-0000-0000-000000000002', 900 + n), code, who || ' can''t let anyone in') FROM (VALUES (4, 'a plain member', '42501'), (5, 'a suspended social chair', 'P0002'), (6, 'another chapter''s owner', 'P0002'), (0, 'someone signed out', '42501')) AS v(n, who, code);
SELECT is((pg_temp.ask(1, format('event_occupancy(%L)', pg_temp.ev(1))) - 'capacity')::text, '{"guests": 1, "inside": 1, "members": 0, "recruits": 0}', 'a walk-in from before counts once');

SELECT is(pg_temp.pass(3, 1, 1), 'host_outside 1', 'a guest waits until their host is inside');
SELECT is(pg_temp.admit(3, 'member', 'a3641000-0000-0000-0000-000000000002', 2), 'in 2', 'the host comes in');
SELECT is(pg_temp.pass(3, 1, 3), 'in 3', 'then their guest, by pass');
SELECT is(pg_temp.pass(3, 1, 3), 'in 3', 'the same tap sent again gets the same answer');
SELECT is(pg_temp.admit(3, 'guest', pg_temp.guest(2), 3), 'P0001', 'its key can''t be used for someone else');
SELECT is(pg_temp.pass(3, 1, 4), 'already 3', 'the pass a second time lets nobody in');
SELECT is(pg_temp.pass(3, 5, 5), 'not_on_list 3', 'a pass for another event opens nothing here');
SELECT is(pg_temp.pass(3, 9, 6), 'not_on_list 3', 'nor does one that was never made');

SELECT is(pg_temp.admit(3, 'guest', pg_temp.guest(3), 7), 'full 3', 'three is the capacity');
SELECT is(pg_temp.admit(3, 'guest', pg_temp.guest(3), 8, 'Bartender'), '42501', 'a helper who scans can''t go past it');
SELECT is(pg_temp.admit(1, 'guest', pg_temp.guest(3), 9, '   '), 'full 3', 'an empty reason is no reason');
SELECT is(pg_temp.admit(1, 'guest', pg_temp.guest(3), 10, 'Bartender'), 'in 4', 'whoever keeps the list can, with a reason');
SELECT is((SELECT reason FROM event_door_log WHERE client_key = pg_temp.key(10)), 'Bartender', 'and the log has it');
SELECT is(pg_temp.step(3, format('door_walk_in(%L, ''Sam'', %L)', pg_temp.ev(1), pg_temp.key(11))), 'full 4', 'a walk-in waits too');
SELECT is((SELECT count(*) FROM event_guests WHERE guest_name = 'Sam'), 0::bigint, 'and isn''t left on the list');

SELECT is(pg_temp.step(3, format('door_leave(%L, ''guest'', %L, %L)', pg_temp.ev(1), pg_temp.guest(1), pg_temp.key(12))), 'left 3', 'a guest leaves');
SELECT is(pg_temp.step(3, format('door_leave(%L, ''rsvp'', ''a3646000-0000-0000-0000-000000000001'', %L)', pg_temp.ev(1), pg_temp.key(13))), 'left 2', 'so does the earlier walk-in');
SELECT is(pg_temp.pass(3, 1, 14), 'used 2', 'a used pass doesn''t bring them back');
SELECT is(pg_temp.admit(3, 'guest', pg_temp.guest(1), 15), 'in 3', 'a person at the door can, by name');

-- ── Undo ─────────────────────────────────────────────────────
CREATE FUNCTION pg_temp.undo(n int, p_of int, p_key int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.step(n, format('door_undo(%L, %L, %L)', pg_temp.ev(1), (SELECT id FROM event_door_log WHERE client_key = pg_temp.key(p_of)), pg_temp.key(p_key))) $$;
SELECT is(pg_temp.undo(3, 12, 16), 'P0001', 'an earlier step can''t be undone before the later one');
SELECT is(pg_temp.undo(3, 15, 17), 'undone 2', 'the last step can');
SELECT is((SELECT status || ' ' || (left_at IS NOT NULL) FROM event_guests WHERE id = pg_temp.guest(1)), 'left true', 'and they have left again');
SELECT is(pg_temp.undo(3, 15, 17), 'undone 2', 'sent again, the same answer');
SELECT is(pg_temp.undo(3, 15, 18), 'P0001', 'it is undone once');
SELECT is(pg_temp.undo(3, 2, 19), 'undone 1', 'the member''s entry is taken back');
SELECT is((SELECT checked_in FROM event_rsvps WHERE event_id = pg_temp.ev(1) AND member_id = 'a3641000-0000-0000-0000-000000000002'), false, 'also in attendance');

SELECT is(pg_temp.step(3, format('door_turn_away(%L, ''guest'', %L, %L, '''')', pg_temp.ev(1), pg_temp.guest(4), pg_temp.key(20))), 'P0001', 'turning someone away needs a reason');
SELECT is(pg_temp.step(3, format('door_turn_away(%L, ''guest'', %L, %L, ''No ID'')', pg_temp.ev(1), pg_temp.guest(4), pg_temp.key(21))), 'turned_away 1', 'a person decides it');
SELECT is(pg_temp.pass(3, 4, 22), 'turned_away 1', 'their pass says so on every phone');
SELECT is(pg_temp.undo(3, 21, 23), 'undone 1', 'and it can be taken back');
SELECT is(pg_temp.pass(3, 4, 24), 'in 2', 'then they come in');

-- ── The older ways in, and the count against the log ─────────
SELECT is(pg_temp.ask(3, format('event_door_check_in(%L, ''member'', ''a3641000-0000-0000-0000-000000000004'')', pg_temp.ev(1))) ->> 'result', 'checked_in', 'a ticket scan goes through the same door');
SELECT is(pg_temp.ask(3, format('event_door_check_in(%L, ''member'', ''a3641000-0000-0000-0000-000000000002'')', pg_temp.ev(1))) ->> 'result', 'P0001', 'and is held when it is full');
SELECT is((SELECT count(*) FILTER (WHERE action = 'entry') - count(*) FILTER (WHERE action = 'exit' AND rsvp_id IS NULL) FROM event_door_log l WHERE event_id = pg_temp.ev(1) AND action <> 'undo' AND NOT EXISTS (SELECT 1 FROM event_door_log u WHERE u.undoes = l.id)),
  (event_occupancy(pg_temp.ev(1)) ->> 'inside')::bigint, 'after exits and undos, the log still adds up to the count');
SELECT is(pg_temp.ask(n, format('event_occupancy(%L)', pg_temp.ev(1))) ->> 'inside', NULL, 'person ' || n || ' gets no count') FROM unnest(ARRAY[4, 5, 6]) n;
CREATE FUNCTION pg_temp.tries(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := 'done';
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a3640000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
SELECT is(pg_temp.tries(2, 'UPDATE event_rsvps SET left_at = now() WHERE member_id = ''a3641000-0000-0000-0000-000000000002'''), '42501', 'nobody writes who left by hand');
SELECT is(pg_temp.tries(1, format('INSERT INTO event_door_log (org_id, event_id, guest_id, action, client_key) VALUES (''a364aaaa-0000-0000-0000-000000000000'', %L, %L, ''entry'', gen_random_uuid())', pg_temp.ev(1), pg_temp.guest(1))), '42501', 'or the log');

UPDATE organizations SET settings = '{}' WHERE id = 'a364aaaa-0000-0000-0000-000000000000';
SELECT is(pg_temp.pass(1, 2, 30), 'P0001', 'with the switch off the party door does nothing');
SELECT is(pg_temp.ask(3, format('event_door_check_in(%L, ''member'', ''a3641000-0000-0000-0000-000000000002'')', pg_temp.ev(1))) ->> 'result', 'checked_in', 'and checking in works as before');

SELECT * FROM finish();
ROLLBACK;
