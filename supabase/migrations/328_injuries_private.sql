-- 328: injury details stay with the player and the roles that handle injuries.
--
-- sports_injuries is read with view_injuries or manage_injuries and written with
-- manage_injuries, by role or seat. The roles are the ones that could before.
-- A player still reads their own.
--
-- The roster says only whether a player is unavailable (is_unavailable). It is
-- worked out here from the open injury reports, so no screen has to set it, and
-- is_injured stays empty. Additive, safe to run twice.
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sports_injuries' LOOP
    EXECUTE format('DROP POLICY %I ON public.sports_injuries', p.policyname);
  END LOOP;
END $$;
CREATE POLICY sports_injuries_select ON public.sports_injuries FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.my_orgs_with(ARRAY['view_injuries', 'manage_injuries']::text[]))
    OR (public.is_org_member(org_id) AND public.is_own_member_profile(member_id, org_id)));
CREATE POLICY sports_injuries_write ON public.sports_injuries FOR ALL TO authenticated
  USING (org_id IN (SELECT public.my_orgs_with(ARRAY['manage_injuries']::text[])))
  WITH CHECK (org_id IN (SELECT public.my_orgs_with(ARRAY['manage_injuries']::text[]))
    -- The player is on this team's roster.
    AND EXISTS (SELECT 1 FROM public.member_profiles mp WHERE mp.id = sports_injuries.member_id AND mp.org_id = sports_injuries.org_id));

ALTER TABLE public.member_profiles ADD COLUMN IF NOT EXISTS is_unavailable boolean NOT NULL DEFAULT false;
GRANT SELECT (is_unavailable) ON public.member_profiles TO authenticated;
COMMENT ON COLUMN public.member_profiles.is_unavailable IS 'Worked out from open injury reports. Says that a player can''t play, never why.';
COMMENT ON COLUMN public.member_profiles.is_injured IS 'No longer used: always false. See is_unavailable (migration 328).';

DROP TRIGGER IF EXISTS member_profiles_availability ON public.member_profiles;
UPDATE public.member_profiles mp SET is_unavailable = true
 WHERE NOT mp.is_unavailable AND (mp.is_injured OR EXISTS (SELECT 1 FROM public.sports_injuries i WHERE i.member_id = mp.id AND NOT coalesce(i.is_cleared, false)));
UPDATE public.member_profiles SET is_injured = false WHERE is_injured;

CREATE OR REPLACE FUNCTION public.member_profile_availability()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.is_injured := false;
  NEW.is_unavailable := EXISTS (SELECT 1 FROM public.sports_injuries i WHERE i.member_id = NEW.id AND NOT coalesce(i.is_cleared, false));
  RETURN NEW;
END;
$$;
-- Whatever someone sends for either column, the reports decide.
CREATE TRIGGER member_profiles_availability BEFORE INSERT OR UPDATE OF is_injured, is_unavailable ON public.member_profiles
  FOR EACH ROW EXECUTE FUNCTION public.member_profile_availability();

CREATE OR REPLACE FUNCTION public.injury_changes_availability()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.member_profiles SET is_unavailable = is_unavailable
  WHERE id IN (CASE WHEN TG_OP <> 'INSERT' THEN OLD.member_id END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.member_id END);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS sports_injuries_availability ON public.sports_injuries;
CREATE TRIGGER sports_injuries_availability AFTER INSERT OR DELETE OR UPDATE OF is_cleared, member_id ON public.sports_injuries
  FOR EACH ROW EXECUTE FUNCTION public.injury_changes_availability();
REVOKE ALL ON FUNCTION public.member_profile_availability(), public.injury_changes_availability() FROM PUBLIC, anon, authenticated;
