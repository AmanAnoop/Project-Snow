-- A feature for one chapter: only the server changes it, and every change is written down (migration 355). Run with: supabase test db
-- People: 1 owner, 2 president, 3 plain member, 4 suspended owner, 5 another chapter's owner, 0 signed out.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();
INSERT INTO auth.users (id, email) SELECT ('a3550000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'p355-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a355aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A355ONE1', 'a355-one', '{"motto": "x", "platform_modules": {"vendors": true}}'), ('a355bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A355TWO2', 'a355-two', '{}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3550000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a355aaaa', 'owner', 'active'), (2, 'a355aaaa', 'president', 'active'), (3, 'a355aaaa', 'general_member', 'active'), (4, 'a355aaaa', 'owner', 'suspended'), (5, 'a355bbbb', 'owner', 'active')) AS p(n, o, r, s);
CREATE FUNCTION pg_temp.ask(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3550000-0000-0000-0001-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE n WHEN 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE p_sql INTO v; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN coalesce(v, 'nothing');
END;
$$;
CREATE FUNCTION pg_temp.modules() RETURNS jsonb LANGUAGE sql AS $$ SELECT settings -> 'platform_modules' FROM public.organizations WHERE id = 'a355aaaa-0000-0000-0000-000000000000' $$;

SELECT is(pg_temp.ask(n, 'SELECT platform_set_org_modules(''a355aaaa-0000-0000-0000-000000000000'', ''{"short_menu": true}'', ''a3550000-0000-0000-0001-000000000001'')'), '42501', 'person ' || n || ' can''t call it') FROM generate_series(0, 5) AS n;
SELECT pg_temp.ask(n, 'UPDATE organizations SET settings = settings || ''{"platform_modules": {"short_menu": true}}'' WHERE id = ''a355aaaa-0000-0000-0000-000000000000''') FROM generate_series(0, 5) AS n;
SELECT is(pg_temp.modules(), '{"vendors": true}'::jsonb, 'and nobody, the owner included, changes it on the chapter itself');

SET LOCAL ROLE service_role;
SELECT is(platform_set_org_modules('a355aaaa-0000-0000-0000-000000000000', '{"short_menu": true}', 'a3550000-0000-0000-0001-000000000006'), '{"vendors": true, "short_menu": true}'::jsonb, 'the server turns one on and keeps the others');
SELECT platform_set_org_modules('a355aaaa-0000-0000-0000-000000000000', '{"short_menu": true}', 'a3550000-0000-0000-0001-000000000006');
SELECT is(platform_set_org_modules('a3559999-0000-0000-0000-000000000000', '{"short_menu": true}', 'a3550000-0000-0000-0001-000000000006'), NULL, 'an unknown chapter changes nothing');
SELECT throws_ok(format('SELECT platform_set_org_modules(''a355aaaa-0000-0000-0000-000000000000'', %L, %L)', c, a), '22023', NULL, 'refuses ' || coalesce(c, 'nothing') || ' by ' || coalesce(a, 'nobody'))
FROM (VALUES ('{"short_menu": "yes"}', 'a3550000-0000-0000-0001-000000000006'), ('[]', 'a3550000-0000-0000-0001-000000000006'), ('{}', 'a3550000-0000-0000-0001-000000000006'), (NULL, 'a3550000-0000-0000-0001-000000000006'), ('{"short_menu": false}', NULL)) AS v(c, a);
RESET ROLE;
SELECT is((SELECT settings ->> 'motto' FROM organizations WHERE id = 'a355aaaa-0000-0000-0000-000000000000'), 'x', 'the chapter''s own settings stay');
SELECT is((SELECT settings FROM organizations WHERE id = 'a355bbbb-0000-0000-0000-000000000000'), '{}'::jsonb, 'and so does the other chapter');
SELECT is((SELECT string_agg(right(actor_id::text, 1) || ' ' || (metadata ->> 'changes') || ' ' || (created_at IS NOT NULL), ', ') FROM audit_logs WHERE org_id = 'a355aaaa-0000-0000-0000-000000000000' AND action = 'platform_org_modules_updated'), '6 {"short_menu": true} true', 'one change is one entry, with who and when');
SELECT * FROM finish();
ROLLBACK;
