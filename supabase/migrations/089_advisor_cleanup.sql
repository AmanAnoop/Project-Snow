-- 089: advisor clean-up after 084–088.
--   * duplicate_index: 12 pairs of identical indexes (an older index and the
--     `idx_fk_*` one added in 077). Keep one of each; drop the other. No
--     column or table is dropped.
--   * multiple_permissive_policies: reimbursements had two UPDATE policies
--     (officer review and the requester's own edits). Merged into one with
--     the same meaning (either condition allows the update); the routing
--     trigger from 087 still decides what each person may change.

-- ── 1. Duplicate indexes ─────────────────────────────────────
DROP INDEX IF EXISTS public.idx_budgets_event;                    -- = idx_fk_budgets_event_id
DROP INDEX IF EXISTS public.idx_fk_event_pnm_invites_org_id;      -- = idx_event_pnm_invites_org
DROP INDEX IF EXISTS public.idx_fk_event_pnm_invites_pnm_id;      -- = idx_event_pnm_invites_pnm
DROP INDEX IF EXISTS public.idx_payment_plans_payment;            -- = idx_fk_payment_plans_payment_id
DROP INDEX IF EXISTS public.idx_fk_pnm_enrichment_logs_actor_id;  -- = idx_pnm_enrichment_logs_actor
DROP INDEX IF EXISTS public.idx_fk_pnm_enrichment_logs_org_id;    -- = idx_pnm_enrichment_logs_org
DROP INDEX IF EXISTS public.idx_fk_pnm_enrichment_logs_pnm_id;    -- = idx_pnm_enrichment_logs_pnm
DROP INDEX IF EXISTS public.idx_fk_pnm_evaluations_evaluator_id;  -- = idx_pnm_evaluations_evaluator
DROP INDEX IF EXISTS public.idx_fk_pnm_relationships_member_id;   -- = idx_pnm_relationships_member
DROP INDEX IF EXISTS public.idx_fk_pnm_rush_matches_member_id;    -- = idx_pnm_rush_matches_member
DROP INDEX IF EXISTS public.idx_study_hours_verified_by;          -- = idx_fk_study_hours_verified_by
DROP INDEX IF EXISTS public.idx_tasks_event;                      -- = idx_fk_tasks_event_id

-- Make sure every one of those foreign keys still has an index (in case one
-- side of a pair was missing on some database).
CREATE INDEX IF NOT EXISTS idx_fk_budgets_event_id ON public.budgets(event_id);
CREATE INDEX IF NOT EXISTS idx_event_pnm_invites_org ON public.event_pnm_invites(org_id);
CREATE INDEX IF NOT EXISTS idx_event_pnm_invites_pnm ON public.event_pnm_invites(pnm_id);
CREATE INDEX IF NOT EXISTS idx_fk_payment_plans_payment_id ON public.payment_plans(payment_id);
CREATE INDEX IF NOT EXISTS idx_pnm_enrichment_logs_actor ON public.pnm_enrichment_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_pnm_enrichment_logs_org ON public.pnm_enrichment_logs(org_id);
CREATE INDEX IF NOT EXISTS idx_pnm_enrichment_logs_pnm ON public.pnm_enrichment_logs(pnm_id);
CREATE INDEX IF NOT EXISTS idx_pnm_evaluations_evaluator ON public.pnm_evaluations(evaluator_id);
CREATE INDEX IF NOT EXISTS idx_pnm_relationships_member ON public.pnm_relationships(member_id);
CREATE INDEX IF NOT EXISTS idx_pnm_rush_matches_member ON public.pnm_rush_matches(member_id);
CREATE INDEX IF NOT EXISTS idx_fk_study_hours_verified_by ON public.study_hours(verified_by);
CREATE INDEX IF NOT EXISTS idx_fk_tasks_event_id ON public.tasks(event_id);

-- ── 2. One UPDATE policy on reimbursements ───────────────────
DROP POLICY IF EXISTS reimbursements_officer_update ON public.reimbursements;
DROP POLICY IF EXISTS reimbursements_submitter_update ON public.reimbursements;
DROP POLICY IF EXISTS reimbursements_update ON public.reimbursements;
CREATE POLICY reimbursements_update ON public.reimbursements FOR UPDATE TO authenticated
  USING (
    -- Officers who review money, never on their own request.
    (
      (public.is_org_finance_officer(org_id) OR public.is_org_budget_editor(org_id)
        OR public.org_role(org_id) = 'advisor')
      AND submitted_by IS DISTINCT FROM (SELECT auth.uid())
    )
    -- The requester, while the request is submitted or sent back.
    OR (
      public.is_org_member(org_id)
      AND submitted_by = (SELECT auth.uid())
      AND status::text IN ('submitted', 'needs_info')
    )
  )
  WITH CHECK (
    (
      (public.is_org_finance_officer(org_id) OR public.is_org_budget_editor(org_id)
        OR public.org_role(org_id) = 'advisor')
      AND submitted_by IS DISTINCT FROM (SELECT auth.uid())
    )
    OR (
      public.is_org_member(org_id)
      AND submitted_by = (SELECT auth.uid())
      AND status::text IN ('submitted', 'needs_info')
    )
  );
