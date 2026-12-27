-- GreekMatch: who a profile belongs to, whether it is verified and whether it
-- is suspended are not the person's to change. A suspended profile is not
-- shown, and cannot like or send messages. The platform team sets the
-- suspension with the server key. Safe to run again.

ALTER TABLE public.greekmatch_profiles ADD COLUMN IF NOT EXISTS suspended_at timestamptz;

-- Suspensions made before this field. The database does not know who is on the
-- platform team, so this is a step to run once at release, before GreekMatch is
-- switched on, with the addresses in PLATFORM_ADMIN_EMAILS:
--   SELECT public.greekmatch_carry_over_suspensions(ARRAY['name@example.com']);
-- Only decisions recorded by those confirmed accounts count, whatever chapter
-- they belong to, and the latest one for a person decides. Paused or switched
-- off says nothing: a person can do both themselves, and both are left as they
-- are. It returns how many profiles it suspended.
DROP FUNCTION IF EXISTS public.greekmatch_carry_over_suspensions();
CREATE OR REPLACE FUNCTION public.greekmatch_carry_over_suspensions(p_team_emails text[])
RETURNS integer LANGUAGE sql SET search_path = '' AS $$
  WITH team AS (
    SELECT u.id FROM auth.users u
    WHERE u.email_confirmed_at IS NOT NULL
      AND lower(u.email) IN (SELECT lower(btrim(e)) FROM unnest(p_team_emails) e)
  ), done AS (
    UPDATE public.greekmatch_profiles p SET suspended_at = now()
    WHERE p.suspended_at IS NULL AND (
      SELECT a.action FROM public.audit_logs a
      WHERE a.resource_type = 'greekmatch_profiles' AND a.resource_id = p.user_id::text
        AND a.action IN ('greekmatch_profile_suspended', 'greekmatch_profile_unsuspended')
        AND a.actor_id IN (SELECT id FROM team)
      ORDER BY a.created_at DESC LIMIT 1) = 'greekmatch_profile_suspended'
    RETURNING 1
  )
  SELECT count(*)::integer FROM done;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_carry_over_suspensions(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.greekmatch_carry_over_suspensions(text[]) TO service_role;

CREATE OR REPLACE FUNCTION public.greekmatch_protect_profile()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT public.is_end_user_session() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    -- Deleting and starting again would lift the suspension.
    IF OLD.suspended_at IS NOT NULL THEN
      RAISE EXCEPTION 'This profile is suspended' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.verified OR NEW.suspended_at IS NOT NULL THEN
      RAISE EXCEPTION 'That is set by TouseOS' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.org_members m
      WHERE m.org_id = NEW.org_id AND m.user_id = NEW.user_id AND m.status::text = 'active') THEN
      RAISE EXCEPTION 'Choose a chapter you belong to' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.verified IS DISTINCT FROM OLD.verified
     OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     -- The chapter changes only when the person has really moved: out of the
     -- old one and into the new one.
     OR (NEW.org_id IS DISTINCT FROM OLD.org_id AND NOT (
       EXISTS (SELECT 1 FROM public.org_members m
         WHERE m.org_id = NEW.org_id AND m.user_id = OLD.user_id AND m.status::text = 'active')
       AND NOT EXISTS (SELECT 1 FROM public.org_members m
         WHERE m.org_id = OLD.org_id AND m.user_id = OLD.user_id AND m.status::text NOT IN ('removed', 'pending_invite')))) THEN
    RAISE EXCEPTION 'That is set by TouseOS' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_protect_profile() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_greekmatch_protect_profile ON public.greekmatch_profiles;
CREATE TRIGGER trg_greekmatch_protect_profile BEFORE INSERT OR UPDATE OR DELETE ON public.greekmatch_profiles
  FOR EACH ROW EXECUTE FUNCTION public.greekmatch_protect_profile();

-- A suspended profile is not an active one, which stops browsing.
CREATE OR REPLACE FUNCTION public.greekmatch_has_active_profile(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (p_user_id = (SELECT auth.uid()) OR NOT public.is_end_user_session()) AND EXISTS (
    SELECT 1 FROM public.greekmatch_profiles p
    WHERE p.user_id = p_user_id AND p.is_active AND NOT p.paused AND p.suspended_at IS NULL
  );
$$;

-- Reading: your own profile, or someone else's that may be shown. Migration 084
-- merged the two rules of 071 under another name, so every read rule is
-- replaced rather than one by name. Permissive rules add up: a leftover one
-- would still show what this one hides.
DO $$
DECLARE pol record;
BEGIN
  FOR pol IN SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'greekmatch_profiles' AND cmd = 'SELECT' AND permissive = 'PERMISSIVE'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.greekmatch_profiles', pol.policyname);
  END LOOP;
END;
$$;
CREATE POLICY "gm_profiles_read" ON public.greekmatch_profiles FOR SELECT
  USING (
    user_id = (SELECT auth.uid())
    OR (
      is_active AND NOT paused AND suspended_at IS NULL
      AND public.greekmatch_enabled_for((SELECT auth.uid()))
      AND public.greekmatch_has_active_profile((SELECT auth.uid()))
      AND NOT EXISTS (
        SELECT 1 FROM public.greekmatch_blocks b
        WHERE (b.blocker_id = (SELECT auth.uid()) AND b.blocked_id = greekmatch_profiles.user_id)
           OR (b.blocker_id = greekmatch_profiles.user_id AND b.blocked_id = (SELECT auth.uid()))
      )
    )
  );

-- Blocking, reporting and passing stay open to everyone; liking does not.
DROP POLICY IF EXISTS "gm_interactions_own" ON public.greekmatch_interactions;
CREATE POLICY "gm_interactions_own" ON public.greekmatch_interactions FOR ALL
  USING (actor_id = auth.uid())
  WITH CHECK (
    actor_id = auth.uid() AND target_id <> auth.uid() AND public.greekmatch_enabled_for(auth.uid())
    AND (action NOT IN ('like', 'super_like') OR public.greekmatch_has_active_profile(auth.uid()))
  );

DROP POLICY IF EXISTS "gm_messages_insert" ON public.greekmatch_messages;
CREATE POLICY "gm_messages_insert" ON public.greekmatch_messages FOR INSERT
  WITH CHECK (
    sender_id = auth.uid()
    AND public.greekmatch_has_active_profile(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.greekmatch_matches m
      WHERE m.id = greekmatch_messages.match_id
        AND (m.user_a_id = auth.uid() OR m.user_b_id = auth.uid())
        AND NOT m.user_a_unmatched AND NOT m.user_b_unmatched
    )
  );
