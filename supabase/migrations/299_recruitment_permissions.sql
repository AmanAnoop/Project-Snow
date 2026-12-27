-- 299: recruitment records are opened by permission, and every role keeps the
-- access it has today (Aman's decision, 2026-12-26, on #312).
--
-- Three permissions write down what officer roles can already do. They come from
-- a role only. A seat uses "View recruitment records" or "Manage recruitment".
--   edit_recruits             recruit records, texts and event invites; reading
--                             connections and matches; the evaluations you wrote
--   edit_recruit_connections  who knows which recruit
--   edit_recruit_matches      suggested matches and their log
-- Everyone's evaluations stay with manage_recruitment. The author of one needs
-- to be able to open recruit records in that recruit's chapter now, like anyone
-- else: to read it, to change it, and for the recruit it is moved to.
-- Bid votes are unchanged.
-- Safe to run twice.
INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('edit_recruits', 'Open and update recruit records', true, false),
  ('edit_recruit_connections', 'Record who knows a recruit', true, false),
  ('edit_recruit_matches', 'Update suggested recruit matches', true, false)
ON CONFLICT (key) DO UPDATE
  SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;

INSERT INTO public.role_permissions (role, permission)
SELECT role, unnest(grants)
FROM (VALUES
  ('owner', ARRAY['edit_recruits', 'edit_recruit_connections', 'edit_recruit_matches']::text[]),
  ('president', ARRAY['edit_recruits', 'edit_recruit_connections', 'edit_recruit_matches']::text[]),
  ('vice_president', ARRAY['edit_recruits', 'edit_recruit_connections', 'edit_recruit_matches']::text[]),
  ('recruitment_chair', ARRAY['edit_recruits', 'edit_recruit_connections', 'edit_recruit_matches']::text[]),
  ('social_chair', ARRAY['edit_recruits', 'edit_recruit_connections', 'edit_recruit_matches']::text[]),
  ('nme_chair', ARRAY['edit_recruits', 'edit_recruit_connections', 'edit_recruit_matches']::text[]),
  ('secretary', ARRAY['edit_recruits', 'edit_recruit_connections']::text[]),
  ('treasurer', ARRAY['edit_recruits']::text[]),
  ('risk_manager', ARRAY['edit_recruits']::text[]),
  ('philanthropy_chair', ARRAY['edit_recruits']::text[]),
  ('alumni_chair', ARRAY['edit_recruits']::text[]),
  ('standards_chair', ARRAY['edit_recruits']::text[]),
  ('pr_chair', ARRAY['edit_recruits']::text[]),
  ('advisor', ARRAY['edit_recruits']::text[]),
  ('captain', ARRAY['edit_recruits']::text[]),
  ('co_captain', ARRAY['edit_recruits']::text[]),
  ('coach', ARRAY['edit_recruits']::text[]),
  ('travel_coordinator', ARRAY['edit_recruits']::text[]),
  ('equipment_manager', ARRAY['edit_recruits']::text[]),
  ('safety_officer', ARRAY['edit_recruits']::text[])
) AS mapping(role, grants)
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  pol record;
  t record;
  v_manage text := $p$public.has_permission(org_id, 'manage_recruitment')$p$;
  v_edit text := $p$public.has_permission(org_id, 'edit_recruits') OR public.has_permission(org_id, 'manage_recruitment')$p$;
  v_read text := $p$public.has_permission(org_id, 'edit_recruits') OR public.has_permission(org_id, 'manage_recruitment') OR public.has_permission(org_id, 'view_recruitment')$p$;
  v_match text := $p$public.has_permission(org_id, 'edit_recruit_matches') OR public.has_permission(org_id, 'manage_recruitment')$p$;
  -- For tables that reach the chapter through the recruit.
  v_recruit text := 'EXISTS (SELECT 1 FROM public.pnm_leads p WHERE p.id = %I.pnm_id AND (%s))';
BEGIN
  -- Migrations 077 and 084 may have renamed, split or merged these. The rules
  -- that keep suspended people out (228) are restrictive and stay.
  FOR pol IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND permissive = 'PERMISSIVE'
      AND tablename IN ('pnm_leads', 'pnm_texts', 'event_pnm_invites', 'pnm_relationships', 'pnm_rush_matches', 'pnm_enrichment_logs', 'pnm_evaluations')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;

  -- table, who reads, who adds, who changes and removes (null: nobody, as before)
  FOR t IN SELECT * FROM (VALUES
    ('pnm_leads', v_read, v_edit, v_edit, v_edit),
    ('pnm_texts', v_edit, v_edit, v_edit, v_edit),
    ('event_pnm_invites', v_edit, v_edit, v_edit, v_edit),
    ('pnm_rush_matches', v_read, v_match, v_match, v_match),
    ('pnm_enrichment_logs', v_read, v_match, NULL, NULL),
    ('pnm_relationships',
      format(v_recruit, 'pnm_relationships', replace(v_read, 'org_id', 'p.org_id')),
      format(v_recruit, 'pnm_relationships', $p$public.has_permission(p.org_id, 'edit_recruit_connections') OR public.has_permission(p.org_id, 'manage_recruitment')$p$),
      format(v_recruit, 'pnm_relationships', $p$public.has_permission(p.org_id, 'edit_recruit_connections') OR public.has_permission(p.org_id, 'manage_recruitment')$p$),
      format(v_recruit, 'pnm_relationships', $p$public.has_permission(p.org_id, 'edit_recruit_connections') OR public.has_permission(p.org_id, 'manage_recruitment')$p$)),
    ('pnm_evaluations',
      format(v_recruit, 'pnm_evaluations', replace(v_manage || ' OR (pnm_evaluations.evaluator_id = (SELECT auth.uid()) AND (' || v_read || '))', '(org_id', '(p.org_id')),
      '(evaluator_id IS NULL OR evaluator_id = (SELECT auth.uid())) AND ' || format(v_recruit, 'pnm_evaluations', replace(v_edit, 'org_id', 'p.org_id')),
      format(v_recruit, 'pnm_evaluations', replace(v_manage || ' OR (pnm_evaluations.evaluator_id = (SELECT auth.uid()) AND (' || v_edit || '))', '(org_id', '(p.org_id')),
      NULL)
  ) AS v(tbl, reads, adds, changes, removes) LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (%s)', t.tbl || '_select', t.tbl, t.reads);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', t.tbl || '_insert', t.tbl, t.adds);
    IF t.changes IS NOT NULL THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', t.tbl || '_update', t.tbl, t.changes, t.changes);
    END IF;
    IF t.removes IS NOT NULL THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)', t.tbl || '_delete', t.tbl, t.removes);
    END IF;
  END LOOP;
END;
$$;
