-- A host's own guests and the link they share (migration 367). Run with: supabase test db
-- 1 social chair (keeps the list), 2 and 3 members, 4 suspended member, 5 another chapter's owner. 0 signed out, 99 the server.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

UPDATE platform_settings SET value = value || '{"party_door": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3670000-0000-0000-0000-00000000000' || g)::uuid, 'p367-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) SELECT (o || '-0000-0000-0000-000000000000')::uuid, 'Chapter ' || o, 'fraternity', upper(o), o, '{"platform_modules": {"party_door": true}}' FROM unnest(ARRAY['a367aaaa', 'a367bbbb']) o;
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 5 THEN 'a367bbbb-0000-0000-0000-000000000000' ELSE 'a367aaaa-0000-0000-0000-000000000000' END::uuid, ('a3670000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'social_chair', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (4, 'general_member', 'suspended'), (5, 'owner', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (org_id, user_id, full_name, email) VALUES ('a367aaaa-0000-0000-0000-000000000000', 'a3670000-0000-0000-0000-000000000002', 'Alex Kim', 'alex@p367.test');
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3673000-0000-0000-0000-000000000001', 'a367aaaa-0000-0000-0000-000000000000', 'Mixer', now() + interval '1 hour', now() + interval '5 hours');
INSERT INTO event_guest_settings (event_id, org_id, guests_per_member) VALUES ('a3673000-0000-0000-0000-000000000001', 'a367aaaa-0000-0000-0000-000000000000', 2);
INSERT INTO event_guest_invites (event_id, host_user_id, token_hash) SELECT 'a3673000-0000-0000-0000-000000000001', ('a3670000-0000-0000-0000-00000000000' || n)::uuid, repeat(n::text, 64) FROM unnest(ARRAY[2, 4]) n;
CREATE FUNCTION pg_temp.guest(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('a3674000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  IF n <> 99 THEN PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3670000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text END, true); END IF;
  EXECUTE 'SET LOCAL ROLE ' || CASE n WHEN 99 THEN 'service_role' WHEN 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT (' || p_sql || ')::text' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.joins(t int, g int, p_name text) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN length(a) = 36 THEN 'joined' ELSE a END FROM pg_temp.ask(99, format('guest_invite_join(%L, %L, %L, ''+15550100000'', '''')', repeat(t::text, 64), pg_temp.guest(g), p_name)) a $$;

-- ── The link ─────────────────────────────────────────────────
SELECT is(guest_invite_view(repeat('2', 64)) - 'starts_at' - 'time_zone', '{"event": "Mixer", "host": "Alex"}'::jsonb, 'the link shows the event and the host''s first name');
SELECT is(guest_invite_view(repeat('4', 64)), NULL, 'a suspended host''s link shows nothing');
SELECT is(pg_temp.joins(9, 9, 'X'), 'P0001', 'a made-up link adds nobody');
SELECT is(pg_temp.joins(2, 1, '  Sam  ') || pg_temp.joins(2, 1, 'Sam'), 'joinedjoined', 'a guest joins, and sending the form again is the same guest');
SELECT is((SELECT count(*) || ' ' || min(guest_name) || ' ' || min(status) FROM event_guests), '1 Sam invited', 'once, invited');
SELECT is(pg_temp.joins(2, 2, 'Pat'), 'joined', 'a second guest');
SELECT is(pg_temp.joins(2, 3, 'Kim'), 'P0001', 'the link holds to the host''s limit');
SELECT is(pg_temp.ask(2, '(SELECT count(*) FROM event_guests)'), '2', 'the host sees their guests');
SELECT is(pg_temp.ask(3, '(SELECT count(*) FROM event_guests)'), '0', 'another member doesn''t see them');
SELECT is(pg_temp.ask(n, format('guest_invite_join(%L, %L, ''X'', NULL, NULL)', repeat('2', 64), gen_random_uuid())), '42501', 'person ' || n || ' can''t call it past the server') FROM unnest(ARRAY[0, 2]) n;
SELECT is(pg_temp.ask(n, '(SELECT count(*) FROM event_guest_invites)'), '42501', 'or read the links, person ' || n) FROM unnest(ARRAY[0, 1, 2]) n;

-- ── Off the list ─────────────────────────────────────────────
SELECT is(pg_temp.ask(n, format('guest_remove(%L)', pg_temp.guest(1))), code, who || ' can''t remove Alex''s guest') FROM (VALUES (3, 'another member', 'P0002'), (4, 'a suspended member', 'P0002'), (5, 'another chapter', 'P0002'), (0, 'someone signed out', '42501')) v(n, who, code);
SELECT is(pg_temp.ask(2, format('guest_remove(%L)', pg_temp.guest(1))), 'true', 'the host can');
SELECT is(pg_temp.joins(2, 3, 'Kim'), 'joined', 'and that makes room for someone else');
SELECT is(pg_temp.ask(2, format('guest_remove(%L, true)', pg_temp.guest(1))), '42501', 'putting the first one back then waits for room');
SELECT is(pg_temp.joins(2, 1, 'Sam'), 'P0001', 'someone taken off doesn''t come back by sending the form again');
SELECT is(pg_temp.ask(1, format('guest_remove(%L)', pg_temp.guest(2))), 'true', 'whoever keeps the list can too');
SELECT is(pg_temp.ask(2, format('guest_remove(%L, true)', pg_temp.guest(2))), 'true', 'and the host can take that back');
SELECT is((SELECT status FROM event_guests WHERE id = pg_temp.guest(2)), 'invited', 'so they are invited again');
UPDATE event_guests SET status = 'inside' WHERE id = pg_temp.guest(3);
SELECT is(pg_temp.ask(2, format('guest_remove(%L)', pg_temp.guest(3))), 'P0001', 'nobody removes someone who has been at the door');

-- ── The same rules when a member adds by hand ────────────────
UPDATE event_guest_settings SET who_may_bring = 'officers';
SELECT is(pg_temp.joins(2, 5, 'Late'), 'P0001', 'officers only: the member''s link stops too');
UPDATE event_guest_settings SET who_may_bring = 'members', closes_at = now() - interval '1 minute';
SELECT is(pg_temp.joins(2, 5, 'Late'), 'P0001', 'so it does when the list closes');
UPDATE organizations SET settings = '{}' WHERE id = 'a367aaaa-0000-0000-0000-000000000000';
SELECT is(guest_invite_view(repeat('2', 64)), NULL, 'and when the switch is off');

SELECT * FROM finish();
ROLLBACK;
