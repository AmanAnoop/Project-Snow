-- 314: the recruitment rules ask for a person's chapters once per query.
--
-- 299 asks has_permission(chapter, ...) for every row, which is slow on a long
-- list of recruits. my_orgs_with() (307) gives the same answer once for the
-- whole query. Nobody's access changes, and the rest of each rule stays word
-- for word. Safe to run twice.
DO $$
DECLARE
  pol record;
  v_old text := '(?:public\.)?has_permission\(((?:\w+\.)?\w+), (''[a-z_]+''::text)\)';
  v_new text := '(\1 IN (SELECT public.my_orgs_with(ARRAY[\2])))';
BEGIN
  FOR pol IN
    SELECT tablename, policyname, qual, with_check FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('pnm_leads', 'pnm_texts', 'event_pnm_invites', 'pnm_relationships', 'pnm_rush_matches', 'pnm_enrichment_logs', 'pnm_evaluations')
      AND coalesce(qual, '') || ' ' || coalesce(with_check, '') ~ v_old
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I', pol.policyname, pol.tablename)
      || coalesce(' USING (' || regexp_replace(pol.qual, v_old, v_new, 'g') || ')', '')
      || coalesce(' WITH CHECK (' || regexp_replace(pol.with_check, v_old, v_new, 'g') || ')', '');
  END LOOP;
END;
$$;
