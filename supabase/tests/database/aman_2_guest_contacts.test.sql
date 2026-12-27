-- Who gets a guest's phone and email (migration 363). Run with: supabase test db
-- 1 social chair (keeps the guest list), 2 hosts Sam, 3 hosts Pat, 4 helps with the list for one night, 5 scans for one night,
-- 6 suspended social chair, 7 another chapter's owner. 0 signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3630000-0000-0000-0000-00000000000' || g)::uuid, 'p363-' || g || '@test.local' FROM generate_series(1, 7) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a363aaaa-0000-0000-0000-000000000000', 'Chapter 363', 'fraternity', 'A363ONE1', 'a363-one'), ('a363bbbb-0000-0000-0000-000000000000', 'Other 363', 'fraternity', 'A363TWO2', 'a363-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 7 THEN 'a363bbbb-0000-0000-0000-000000000000' ELSE 'a363aaaa-0000-0000-0000-000000000000' END::uuid, ('a3630000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'social_chair', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (4, 'general_member', 'active'), (5, 'general_member', 'active'), (6, 'social_chair', 'suspended'), (7, 'owner', 'active')) AS p(n, role, status);
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3633000-0000-0000-0000-000000000001', 'a363aaaa-0000-0000-0000-000000000000', 'Mixer', now() + interval '1 hour', now() + interval '5 hours');
INSERT INTO event_guests (event_id, guest_name, guest_phone, guest_email, host_user_id, pass_token_hash)
SELECT 'a3633000-0000-0000-0000-000000000001', name, '+1555010' || n || '000', lower(name) || '@guest.test', ('a3630000-0000-0000-0000-00000000000' || n)::uuid, repeat(n::text, 64) FROM (VALUES (2, 'Sam'), (3, 'Pat')) AS g(n, name);
INSERT INTO event_access_grants (event_id, org_id, user_id, permission, granted_by, expires_at)
SELECT 'a3633000-0000-0000-0000-000000000001', 'a363aaaa-0000-0000-0000-000000000000', ('a3630000-0000-0000-0000-00000000000' || n)::uuid, p, 'a3630000-0000-0000-0000-000000000001', now() + interval '10 hours'
FROM (VALUES (4, 'manage_guest_lists'), (4, 'scan_tickets'), (5, 'scan_tickets')) AS v(n, p);

CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3630000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE 'SELECT coalesce((' || p_sql || ')::text, ''none'')' INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE TEMP TABLE people (n int, who text, names text, contacts text);
INSERT INTO people VALUES
  (1, 'the social chair', 'Pat Sam', 'pat@guest.test sam@guest.test'), (2, 'Sam''s host', 'Sam', 'sam@guest.test'), (3, 'Pat''s host', 'Pat', 'pat@guest.test'),
  (4, 'a helper with the list for one night', 'Pat Sam', 'none'), (5, 'a helper who scans', 'none', 'none'),
  (6, 'a suspended social chair', 'none', 'none'), (7, 'another chapter''s owner', 'none', 'none'), (0, 'someone signed out', '42501', '42501');
SELECT is(pg_temp.ask(n, 'SELECT string_agg(guest_name, '' '' ORDER BY guest_name) FROM event_guests'), names, who || ' sees the names: ' || names) FROM people;
SELECT is(pg_temp.ask(n, 'SELECT string_agg(guest_email, '' '' ORDER BY guest_email) FROM event_guest_contacts(''a3633000-0000-0000-0000-000000000001'')'), contacts, who || ' gets contacts: ' || contacts) FROM people;
SELECT is(pg_temp.ask(n, 'SELECT max(' || c || ') FROM event_guests'), '42501', 'person ' || n || ' can''t read ' || c || ' from the table')
FROM generate_series(0, 7) n, unnest(ARRAY['guest_phone', 'guest_email', 'pass_token_hash']) c;
SELECT is(pg_temp.ask(n, 'SELECT count(*) FROM (SELECT * FROM event_guests) g'), '42501', 'nor by asking for everything') FROM unnest(ARRAY[1, 2, 4, 5]) n;
-- A guest reply by link never had contacts, and neither does the list of who is coming.
SELECT is((SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('event_rsvps', 'event_guest_replies') AND column_name ~ 'phone|email'), 0::bigint, 'nothing else the door reads has a phone or email column');

SELECT * FROM finish();
ROLLBACK;
