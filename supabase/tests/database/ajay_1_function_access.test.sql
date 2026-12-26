-- Who can call the elevated functions in public (migration 236).
-- Run with: supabase test db
--
-- A signed-out visitor can call only the functions listed here. If this test
-- names your new function, either add
--   REVOKE ALL ON FUNCTION public.your_function(...) FROM PUBLIC, anon;
-- to its migration, or, if a public page really needs it, add it to the list
-- with the reason.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

CREATE TEMP TABLE open_to_visitors (name text PRIMARY KEY, reason text NOT NULL);
INSERT INTO open_to_visitors VALUES
  ('get_public_event', 'shared event page'),
  ('get_public_org_by_join_slug', 'recruitment interest page'),
  ('join_link_preview', 'join link page, before signing in'),
  ('officer_invite_preview', 'officer invite page, before signing in'),
  ('has_permission', 'access rules; false for visitors'),
  ('is_org_member', 'access rules; false for visitors'),
  ('is_org_officer', 'access rules; false for visitors'),
  ('is_org_admin', 'access rules; false for visitors'),
  ('is_org_finance_officer', 'access rules; false for visitors'),
  ('is_org_budget_editor', 'access rules; false for visitors'),
  ('is_chat_room_member', 'access rules; false for visitors'),
  ('can_post_in_chat_room', 'access rules; false for visitors'),
  ('can_add_chat_room_member', 'access rules; false for visitors'),
  ('is_own_member_profile', 'access rules; false for visitors'),
  ('event_org_id', 'RSVP rules; only a chapter id');

CREATE TEMP TABLE elevated AS
SELECT p.oid, p.proname::text AS name, p.oid::regprocedure::text AS sig, p.prorettype = 'pg_catalog.trigger'::regtype AS is_trigger, p.proconfig, p.prosecdef
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.prokind = 'f'
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');

SELECT is((SELECT string_agg(sig, ', ' ORDER BY sig) FROM elevated
    WHERE prosecdef AND NOT is_trigger AND has_function_privilege('anon', oid, 'EXECUTE') AND name NOT IN (SELECT name FROM open_to_visitors)),
  NULL, 'visitors can call only the functions on the list');
SELECT is((SELECT string_agg(name, ', ' ORDER BY name) FROM open_to_visitors l
    WHERE NOT EXISTS (SELECT 1 FROM elevated e WHERE e.name = l.name AND e.prosecdef AND has_function_privilege('anon', e.oid, 'EXECUTE'))),
  NULL, 'and the list has nothing out of date');
SELECT is((SELECT string_agg(sig, ', ' ORDER BY sig) FROM elevated e
    WHERE prosecdef AND NOT is_trigger AND has_function_privilege('anon', oid, 'EXECUTE')
      AND coalesce(obj_description(oid, 'pg_proc'), '') NOT LIKE 'Signed-out visitors: %'),
  NULL, 'each has its reason written next to it');
SELECT is((SELECT string_agg(sig, ', ' ORDER BY sig) FROM elevated
    WHERE is_trigger AND (has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE'))),
  NULL, 'nobody calls a trigger function directly');
SELECT is((SELECT string_agg(sig, ', ' ORDER BY sig) FROM elevated
    WHERE prosecdef AND NOT EXISTS (SELECT 1 FROM unnest(proconfig) c WHERE c LIKE 'search_path=%')),
  NULL, 'every elevated function fixes its search path');
-- For whoever reviews this: what signed-in people can call.
SELECT diag('Signed-in people can call ' || count(*) || ': ' || string_agg(name, ', ' ORDER BY name)) FROM elevated
WHERE prosecdef AND NOT is_trigger AND has_function_privilege('authenticated', oid, 'EXECUTE');

-- ── What a visitor gets from them ────────────────────────────
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES ('a236aaaa-0000-0000-0000-000000000000', 'Visited', 'fraternity', 'A236ONE1', 'a236-one');
INSERT INTO events (id, org_id, title, type, starts_at, status, is_private) VALUES
  ('a2363000-0000-0000-0000-000000000001', 'a236aaaa-0000-0000-0000-000000000000', 'Open house', 'mixer', now() + interval '1 day', 'upcoming', false),
  ('a2363000-0000-0000-0000-000000000002', 'a236aaaa-0000-0000-0000-000000000000', 'Private', 'mixer', now() + interval '1 day', 'upcoming', true);
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT ok(NOT (public.has_permission(o, 'view_roster') OR public.is_org_member(o) OR public.is_org_officer(o) OR public.is_org_admin(o)
  OR public.is_org_finance_officer(o) OR public.is_org_budget_editor(o)), 'a visitor is nobody in the chapter')
FROM (SELECT 'a236aaaa-0000-0000-0000-000000000000'::uuid AS o) x;
SELECT is(public.get_public_event('a2363000-0000-0000-0000-000000000001') ->> 'title', 'Open house', 'the shared event page still works');
SELECT is(public.get_public_event('a2363000-0000-0000-0000-000000000002'), NULL, 'a private event shows nothing');
SELECT is((SELECT name FROM public.get_public_org_by_join_slug('a236-one')), 'Visited', 'so does the interest page');
SELECT is((SELECT count(*) FROM events) + (SELECT count(*) FROM event_rsvps) + (SELECT count(*) FROM payments), 0::bigint, 'and the tables show a visitor no rows, without an error');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
