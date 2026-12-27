-- What a phone at the party door shows (migration 368). Run with: supabase test db
-- 1 social chair, 2 host, 3 one-night helper who scans, 4 plain member, 5 suspended social chair, 6 another chapter's owner. 0 signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();
UPDATE platform_settings SET value = value || '{"party_door": true}' WHERE key = 'feature_flags';
INSERT INTO auth.users (id, email) SELECT ('a3680000-0000-0000-0000-00000000000' || g)::uuid, 'p368-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) SELECT (o || '-0000-0000-0000-000000000000')::uuid, 'Chapter ' || o, 'fraternity', upper(o), o, '{"platform_modules": {"party_door": true}}' FROM unnest(ARRAY['a368aaaa', 'a368bbbb']) o;
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 6 THEN 'a368bbbb-0000-0000-0000-000000000000' ELSE 'a368aaaa-0000-0000-0000-000000000000' END::uuid, ('a3680000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'social_chair', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (4, 'general_member', 'active'), (5, 'social_chair', 'suspended'), (6, 'owner', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (org_id, user_id, full_name, email, membership_status) VALUES ('a368aaaa-0000-0000-0000-000000000000', 'a3680000-0000-0000-0000-000000000002', 'Alex Host', 'alex@p368.test', 'active');
INSERT INTO events (id, org_id, title, starts_at, ends_at) VALUES ('a3683000-0000-0000-0000-000000000001', 'a368aaaa-0000-0000-0000-000000000000', 'Mixer', now() - interval '1 hour', now() + interval '4 hours');
INSERT INTO event_guests (event_id, guest_name, guest_phone, guest_email, host_user_id, status) VALUES
  ('a3683000-0000-0000-0000-000000000001', 'Sam', '+15550100001', 'sam@secret.test', 'a3680000-0000-0000-0000-000000000002', 'invited'), ('a3683000-0000-0000-0000-000000000001', 'Gone', NULL, NULL, NULL, 'removed');
INSERT INTO event_rsvps (event_id, guest_name, status, checked_in) VALUES ('a3683000-0000-0000-0000-000000000001', 'Walk-in', 'going', true);
INSERT INTO pnm_leads (id, org_id, full_name) VALUES ('a3684000-0000-0000-0000-000000000001', 'a368aaaa-0000-0000-0000-000000000000', 'Recruit');
INSERT INTO event_pnm_invites (event_id, org_id, pnm_id) VALUES ('a3683000-0000-0000-0000-000000000001', 'a368aaaa-0000-0000-0000-000000000000', 'a3684000-0000-0000-0000-000000000001');
INSERT INTO event_access_grants (event_id, org_id, user_id, permission, granted_by, expires_at) VALUES ('a3683000-0000-0000-0000-000000000001', 'a368aaaa-0000-0000-0000-000000000000', 'a3680000-0000-0000-0000-000000000003', 'scan_tickets', 'a3680000-0000-0000-0000-000000000001', now() + interval '10 hours');
CREATE FUNCTION pg_temp.list(n int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v jsonb; r text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3680000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN v := public.door_list('a3683000-0000-0000-0000-000000000001'); r := (SELECT string_agg(p ->> 'name' || ' ' || (p ->> 'stands'), ', ' ORDER BY p ->> 'name') FROM jsonb_array_elements(v -> 'people') p) || ' / ' || (v -> 'counts' ->> 'inside') || ' ' || (v ->> 'keeps_list') || CASE WHEN v::text ~ '5550100001|secret' THEN ' CONTACTS' ELSE '' END;
  EXCEPTION WHEN OTHERS THEN r := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN r;
END;
$$;
SELECT is(pg_temp.list(1), 'Alex Host new, Recruit new, Sam new, Walk-in inside / 1 true', 'the social chair sees everyone, and keeps the list');
SELECT is(pg_temp.list(3), 'Alex Host new, Sam new, Walk-in inside / 1 false', 'a one-night helper sees names, no recruits and no contacts');
SELECT is(pg_temp.list(n), code, who) FROM (VALUES (4, '42501', 'a plain member sees nothing'), (5, 'P0002', 'nor a suspended officer'), (6, 'P0002', 'nor another chapter'), (0, '42501', 'nor someone signed out')) v(n, code, who);
SELECT * FROM finish();
ROLLBACK;
