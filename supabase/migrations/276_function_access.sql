-- 276: who can call the elevated functions (SECURITY DEFINER) in public.
--
-- 076 set this up. This brings the functions added since then into line, and
-- writes the reason next to every one a signed-out visitor can call.
-- supabase/tests/database/ajay_1_function_access.test.sql keeps it that way: a
-- new function that signed-out visitors can call has to be added to its list.
-- Safe to run twice.

DO $$
DECLARE
  r record;
  v_auth boolean;
  v_service boolean;
BEGIN
  FOR r IN
    SELECT p.oid, p.oid::regprocedure AS sig, p.proname, p.prosecdef,
      p.prorettype = 'pg_catalog.trigger'::regtype AS is_trigger,
      EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%') AS has_path,
      -- Rules without a role also run for signed-out visitors, and Postgres
      -- checks EXECUTE when it runs them.
      EXISTS (
        SELECT 1 FROM pg_policies pol
        WHERE pol.roles && ARRAY['public', 'anon']::name[]
          AND (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '')) ~ ('\m' || p.proname || '\(')
      ) AS in_open_rule
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  LOOP
    -- Triggers run without EXECUTE, so nobody needs to call these.
    IF r.is_trigger THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
      CONTINUE;
    END IF;
    CONTINUE WHEN NOT r.prosecdef;

    IF NOT r.has_path THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', r.sig);
    END IF;

    IF r.proname IN ('get_public_event', 'get_public_org_by_join_slug', 'join_link_preview', 'officer_invite_preview', 'has_permission') THEN
      CONTINUE;
    ELSIF r.in_open_rule AND has_function_privilege('anon', r.oid, 'EXECUTE') THEN
      EXECUTE format('COMMENT ON FUNCTION %s IS %L', r.sig,
        'Signed-out visitors: called by access rules that also run for them. Answers about the caller, so they get no access from it.');
    ELSE
      -- Keep everyone else exactly as they are.
      v_auth := has_function_privilege('authenticated', r.oid, 'EXECUTE');
      v_service := has_function_privilege('service_role', r.oid, 'EXECUTE');
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
      IF v_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig); END IF;
      IF v_service THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); END IF;
    END IF;
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.get_public_event(uuid) IS
  'Signed-out visitors: the shared event page. Display columns only, and nothing for private, draft or cancelled events.';
COMMENT ON FUNCTION public.get_public_org_by_join_slug(text) IS
  'Signed-out visitors: the recruitment interest page. Display columns only.';
COMMENT ON FUNCTION public.join_link_preview(text) IS
  'Signed-out visitors: the page a join link opens, before they sign in.';
COMMENT ON FUNCTION public.officer_invite_preview(text) IS
  'Signed-out visitors: the page an officer invite opens, before they sign in.';
COMMENT ON FUNCTION public.has_permission(uuid, text) IS
  'Signed-out visitors: called by access rules that also run for them, and always false for them.';
COMMENT ON FUNCTION public.event_org_id(uuid) IS
  'Signed-out visitors: called by the RSVP rules, which also run for them. Returns only the id of the chapter an event belongs to.';

-- These two answer about the person asking, which is how the GreekMatch rules
-- use them. The server can still ask about anyone.
CREATE OR REPLACE FUNCTION public.greekmatch_enabled_for(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (p_user_id = (SELECT auth.uid()) OR NOT public.is_end_user_session()) AND EXISTS (
    SELECT 1 FROM public.org_members om
    JOIN public.organizations o ON o.id = om.org_id
    WHERE om.user_id = p_user_id
      AND om.status::text = 'active'
      AND (o.settings -> 'platform_modules' ->> 'greekmatch') = 'true'
  );
$$;
CREATE OR REPLACE FUNCTION public.greekmatch_has_active_profile(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (p_user_id = (SELECT auth.uid()) OR NOT public.is_end_user_session()) AND EXISTS (
    SELECT 1 FROM public.greekmatch_profiles p
    WHERE p.user_id = p_user_id AND p.is_active = true AND p.paused = false
  );
$$;
