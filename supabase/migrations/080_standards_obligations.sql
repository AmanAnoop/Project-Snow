-- 080: standards links and sanction obligations. Additive and re-runnable.
--
-- A case can come from an incident report and point at the hearing meeting.
-- Sanctions become obligations the member can see and finish; a fine is a
-- real charge (payments row) and is done when paid. When the last open
-- obligation of a resolved case is done or waived, the case closes.

ALTER TABLE public.standards_cases
  ADD COLUMN IF NOT EXISTS incident_report_id uuid REFERENCES public.incident_reports(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS governance_meeting_id uuid REFERENCES public.governance_meetings(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_standards_cases_incident ON public.standards_cases(incident_report_id);
CREATE INDEX IF NOT EXISTS idx_standards_cases_meeting ON public.standards_cases(governance_meeting_id);

CREATE TABLE IF NOT EXISTS public.sanction_obligations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  case_id uuid NOT NULL REFERENCES public.standards_cases(id) ON DELETE CASCADE,
  member_id uuid REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('fine', 'service_hours', 'education', 'probation', 'other')),
  description text NOT NULL CHECK (char_length(description) <= 500),
  amount numeric(12,2) CHECK (amount IS NULL OR amount >= 0),
  hours numeric(6,2) CHECK (hours IS NULL OR hours >= 0),
  due_date date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'waived')),
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  completed_at timestamptz,
  verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sanction_obligations_case ON public.sanction_obligations(case_id);
CREATE INDEX IF NOT EXISTS idx_sanction_obligations_org ON public.sanction_obligations(org_id);
CREATE INDEX IF NOT EXISTS idx_sanction_obligations_member ON public.sanction_obligations(member_id, status);
CREATE INDEX IF NOT EXISTS idx_sanction_obligations_payment ON public.sanction_obligations(payment_id);
CREATE INDEX IF NOT EXISTS idx_sanction_obligations_verified_by ON public.sanction_obligations(verified_by);
CREATE INDEX IF NOT EXISTS idx_sanction_obligations_created_by ON public.sanction_obligations(created_by);

ALTER TABLE public.sanction_obligations ENABLE ROW LEVEL SECURITY;

-- Standards officers manage obligations; the member can see their own
-- (only what they have to do, not the case file).
DROP POLICY IF EXISTS sanction_obligations_select ON public.sanction_obligations;
CREATE POLICY sanction_obligations_select ON public.sanction_obligations FOR SELECT TO authenticated
  USING (
    public.org_role_in(org_id, ARRAY['owner', 'president', 'vice_president', 'standards_chair', 'advisor'])
    OR EXISTS (SELECT 1 FROM public.member_profiles mp WHERE mp.id = member_id AND mp.user_id = (SELECT auth.uid()))
  );
DROP POLICY IF EXISTS sanction_obligations_insert ON public.sanction_obligations;
CREATE POLICY sanction_obligations_insert ON public.sanction_obligations FOR INSERT TO authenticated
  WITH CHECK (public.org_role_in(org_id, ARRAY['owner', 'president', 'vice_president', 'standards_chair', 'advisor']));
-- The respondent can never mark their own obligations done.
DROP POLICY IF EXISTS sanction_obligations_update ON public.sanction_obligations;
CREATE POLICY sanction_obligations_update ON public.sanction_obligations FOR UPDATE TO authenticated
  USING (
    public.org_role_in(org_id, ARRAY['owner', 'president', 'vice_president', 'standards_chair', 'advisor'])
    AND NOT EXISTS (SELECT 1 FROM public.member_profiles mp WHERE mp.id = member_id AND mp.user_id = (SELECT auth.uid()))
  )
  WITH CHECK (public.org_role_in(org_id, ARRAY['owner', 'president', 'vice_president', 'standards_chair', 'advisor']));
DROP POLICY IF EXISTS sanction_obligations_delete ON public.sanction_obligations;
CREATE POLICY sanction_obligations_delete ON public.sanction_obligations FOR DELETE TO authenticated
  USING (public.org_role_in(org_id, ARRAY['owner', 'president', 'standards_chair']));

-- A paid fine completes its obligation.
CREATE OR REPLACE FUNCTION public.trg_payments_complete_fines()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status::text = 'paid' AND OLD.status::text IS DISTINCT FROM 'paid' THEN
    UPDATE public.sanction_obligations
    SET status = 'done', completed_at = now()
    WHERE payment_id = NEW.id AND status = 'open';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS payments_complete_fines ON public.payments;
CREATE TRIGGER payments_complete_fines AFTER UPDATE OF status ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.trg_payments_complete_fines();

-- The last open obligation of a resolved case closes it.
CREATE OR REPLACE FUNCTION public.trg_obligations_close_case()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status <> 'open' AND OLD.status = 'open'
     AND NOT EXISTS (SELECT 1 FROM public.sanction_obligations o WHERE o.case_id = NEW.case_id AND o.status = 'open') THEN
    UPDATE public.standards_cases
    SET status = 'closed', resolved_at = coalesce(resolved_at, now()), updated_at = now()
    WHERE id = NEW.case_id AND status = 'resolved';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS obligations_close_case ON public.sanction_obligations;
CREATE TRIGGER obligations_close_case AFTER UPDATE OF status ON public.sanction_obligations
  FOR EACH ROW EXECUTE FUNCTION public.trg_obligations_close_case();

REVOKE ALL ON FUNCTION public.trg_payments_complete_fines() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_obligations_close_case() FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.sanction_obligations IS
  'What a standards case requires of the member. Fines are charges (payment_id) and complete when paid; the last finished obligation closes a resolved case.';
