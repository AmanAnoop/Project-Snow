-- 300: recruit evaluations follow the same rule as the other recruitment
-- tables (228): only an active member of the chapter can use them.
-- The rule is restrictive, so it holds next to whichever rule lets the person
-- in, and it works before or after 299. Safe to run twice.

-- Whether the signed-in person is an active member of the recruit's chapter.
-- It looks the recruit up itself, because a member who is no longer an officer
-- can still see an evaluation they wrote, but not the recruit's record.
CREATE OR REPLACE FUNCTION public.is_active_in_recruit_chapter(p_pnm_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.pnm_leads p
    WHERE p.id = p_pnm_id AND public.is_active_org_member(p.org_id));
$$;
REVOKE ALL ON FUNCTION public.is_active_in_recruit_chapter(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_in_recruit_chapter(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS pnm_evaluations_active_only ON public.pnm_evaluations;
CREATE POLICY pnm_evaluations_active_only ON public.pnm_evaluations
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.is_active_in_recruit_chapter(pnm_id))
  WITH CHECK (public.is_active_in_recruit_chapter(pnm_id));
