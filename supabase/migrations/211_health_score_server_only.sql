-- 211: Only the server writes the chapter health score history.
--
-- Before: one rule (FOR ALL, is_org_member) let any member insert, change or
-- delete org_health_scores rows. After: members can read their chapter's rows;
-- writes come only from server code using the service role.
--
-- Safe to run twice.

DROP POLICY IF EXISTS org_health_scores_org ON public.org_health_scores;
DROP POLICY IF EXISTS org_health_scores_member_select ON public.org_health_scores;

CREATE POLICY org_health_scores_member_select ON public.org_health_scores
  FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.org_health_scores FROM anon, authenticated;
