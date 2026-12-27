-- Before, during and after a party (migration 369). Run with: supabase test db
-- 1 social chair, 2 helper who scans for one night, 3 plain member, 5 suspended social chair, 6 another chapter's owner. 0 signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();
UPDATE platform_settings SET value = value || '{"party_door": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3690000-0000-0000-0000-00000000000' || g)::uuid, 'p369-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) SELECT (o || '-0000-0000-0000-000000000000')::uuid, 'Chapter ' || o, 'fraternity', upper(o), o, '{"platform_modules": {"party_door": true}}' FROM unnest(ARRAY['a369aaaa', 'a369bbbb']) o;
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 6 THEN 'a369bbbb-0000-0000-0000-000000000000' ELSE 'a369aaaa-0000-0000-0000-000000000000' END::uuid, ('a3690000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'social_chair', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (5, 'social_chair', 'suspended'), (6, 'owner', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (org_id, user_id, full_name, email) SELECT 'a369aaaa-0000-0000-0000-000000000000', ('a3690000-0000-0000-0000-00000000000' || n)::uuid, name, lower(name) || '@p369.test' FROM (VALUES (1, 'Chair'), (2, 'Helper')) v(n, name);
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3693000-0000-0000-0000-000000000001', 'a369aaaa-0000-0000-0000-000000000000', 'Mixer', now() - interval '1 hour', now() + interval '4 hours');
INSERT INTO event_guests (id, event_id, guest_name, guest_phone, guest_email) SELECT ('a3694000-0000-0000-0000-00000000000' || n)::uuid, 'a3693000-0000-0000-0000-000000000001', 'Guest ' || n, '+1555010000' || n, 'g' || n || '@guest.test' FROM generate_series(1, 4) n;
INSERT INTO event_access_grants (event_id, org_id, user_id, permission, granted_by, expires_at) VALUES ('a3693000-0000-0000-0000-000000000001', 'a369aaaa-0000-0000-0000-000000000000', 'a3690000-0000-0000-0000-000000000002', 'scan_tickets', 'a3690000-0000-0000-0000-000000000001', now() + interval '10 hours');
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3690000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT to_jsonb(' || p_sql || ')' INTO v; EXCEPTION WHEN OTHERS THEN v := jsonb_build_object('code', SQLSTATE); END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.of(n int, f text) RETURNS jsonb LANGUAGE sql AS $$ SELECT pg_temp.ask(n, f || '(''a3693000-0000-0000-0000-000000000001'')') $$;
CREATE FUNCTION pg_temp.step(n int, f text, g int, p_more text DEFAULT '') RETURNS uuid LANGUAGE sql AS $$
  SELECT (pg_temp.ask(n, format('%s(''a3693000-0000-0000-0000-000000000001'', ''guest'', ''a3694000-0000-0000-0000-00000000000%s'', gen_random_uuid()%s)', f, g, p_more)) ->> 'log_id')::uuid $$;

-- ── Before ───────────────────────────────────────────────────
SELECT is((SELECT concat_ws(' ', r ->> 'guests', r -> 'door', r ->> 'risk_open', r -> 'settings', r ->> 'keeps_list') FROM pg_temp.of(1, 'party_ready') r), '4 ["Helper"] false null true', 'the social chair sees the list, the door staff and that no rules are set');
UPDATE events SET risk_level = 'high' WHERE id = 'a3693000-0000-0000-0000-000000000001';
SELECT is(pg_temp.of(1, 'party_ready') ->> 'risk_open', 'true', 'high risk that nobody signed is still open');
SELECT is(pg_temp.of(n, f), a, who || ': ' || f) FROM (VALUES (2, 'null'::jsonb, 'a one-night helper'), (3, 'null', 'a plain member'), (5, 'null', 'a suspended officer'), (6, 'null', 'another chapter'), (0, '{"code": "42501"}', 'someone signed out')) v(n, a, who), unnest(ARRAY['party_ready', 'party_report']) f;

-- ── The night ────────────────────────────────────────────────
CREATE TEMP TABLE did (what text, id uuid);
INSERT INTO did VALUES ('one', pg_temp.step(2, 'door_admit', 1));
INSERT INTO did VALUES ('two', pg_temp.step(2, 'door_admit', 2));
INSERT INTO did VALUES ('mistake', pg_temp.step(2, 'door_admit', 3));
SELECT is(pg_temp.ask(2, format('door_undo(''a3693000-0000-0000-0000-000000000001'', %L, gen_random_uuid())', id)) ->> 'result', 'undone', 'an entry by mistake is undone') FROM did WHERE what = 'mistake';
INSERT INTO did VALUES ('no', pg_temp.step(2, 'door_turn_away', 4, ', ''No ID'''));
INSERT INTO did VALUES ('bye', pg_temp.step(2, 'door_leave', 1));
SELECT is(pg_temp.ask(n, format('door_mark_id(''a3693000-0000-0000-0000-000000000001'', %L)', id)) ->> k, a, who) FROM did, (VALUES (2, 'result', 'id_checked', 'the helper marks an ID as checked'), (3, 'code', '42501', 'a plain member can''t')) v(n, k, a, who) WHERE what = 'two';
SELECT is(pg_temp.ask(2, format('door_mark_id(''a3693000-0000-0000-0000-000000000001'', %L)', id)) ->> 'code', 'P0002', 'there is no ID to mark on a refusal') FROM did WHERE what = 'no';

-- ── After ────────────────────────────────────────────────────
SELECT is((SELECT concat_ws(' ', r ->> 'people', r ->> 'entries', r ->> 'exits', r ->> 'ids_checked', r -> 'peak' ->> 'inside') FROM pg_temp.of(1, 'party_report') r), '2 2 1 1 2', 'two people came, one left, one ID, never more than two inside: the mistake isn''t in it');
SELECT is((SELECT (r -> 'refusals' -> 0) - 'at' FROM pg_temp.of(1, 'party_report') r), '{"who": "Guest 4", "why": "No ID", "by": "Helper"}'::jsonb, 'who was turned away, why and by whom');
SELECT is(pg_temp.of(1, 'party_report') -> 'staff', '[{"name": "Helper", "steps": 4}]'::jsonb, 'and who worked the door');
SELECT ok(pg_temp.of(1, 'party_report')::text !~ '5550100|guest.test', 'no phone or email');

-- ── Contacts after 30 days: ready, and called by nothing ─────
SELECT is(guest_contact_clean_up(), 0, 'nothing goes before the time');
UPDATE events SET starts_at = now() - interval '31 days', ends_at = now() - interval '30 days 1 hour' WHERE id = 'a3693000-0000-0000-0000-000000000001';
SELECT is(guest_contact_clean_up(60), 0, 'or before a longer one');
SELECT is(guest_contact_clean_up(), 4, 'then every phone and email goes');
SELECT is((SELECT count(guest_phone) + count(guest_email) || ' ' || count(guest_name) FROM event_guests), '0 4', 'and the names stay for the report');
SELECT ok(NOT has_function_privilege(r, 'guest_contact_clean_up(integer)', 'EXECUTE'), r || ' can''t run it') FROM unnest(ARRAY['anon', 'authenticated']) r;
SELECT * FROM finish();
ROLLBACK;
