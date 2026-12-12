-- 087: reimbursement approval routing, housing rent charges, occupancy dates,
-- maintenance requests. Additive and re-runnable; drops no column or table.
--
-- Reimbursements
--   * Who approved is recorded (treasurer_approved_by / president_approved_by).
--   * The chapter threshold `organizations.settings.reimbursement_exec_threshold`
--     (default 250) is copied onto each new request (approval_threshold).
--   * Trigger `reimbursements_enforce_routing` checks transitions only, so
--     existing rows keep working: a new approval or a move to `approved` needs
--     a receipt, an approver who is not the requester, the right role, and
--     (above the threshold) a president/owner approval by a different person.
--     `paid` only from `approved`. Sending back clears approvals.
--   * Requesters may attach a receipt / edit their own submitted or needs-info
--     request and resubmit it; nothing else.
--   * The budget line can change until the request is paid, and must be an
--     expense line of the event's budget or of the chapter budget.
-- Housing
--   * housing_assignments: org_id (backfilled, kept in sync), rent_amount,
--     rent_period (monthly | semester), updated_at.
--   * payments: housing_assignment_id + rent_period, unique per assignment per
--     period, so rent can be generated again without duplicates.
--   * maintenance_requests (existing table, extended): photo_url, officer note,
--     resolved_by, updated_at; RLS: members see their own, officers see all.
-- Mirrors: lib/reimbursement-routing.ts, lib/housing-charges.ts.

-- ── 1. Reimbursements: columns ───────────────────────────────────────────
ALTER TABLE public.reimbursements
  ADD COLUMN IF NOT EXISTS treasurer_approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS president_approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_reimbursements_treasurer_approved_by ON public.reimbursements(treasurer_approved_by);
CREATE INDEX IF NOT EXISTS idx_reimbursements_president_approved_by ON public.reimbursements(president_approved_by);

-- Backfill: requests approved by a single treasurer step before this
-- migration recorded only the time; reviewed_by is who did it.
UPDATE public.reimbursements
   SET treasurer_approved_by = reviewed_by
 WHERE treasurer_approved_at IS NOT NULL
   AND treasurer_approved_by IS NULL
   AND president_approved_at IS NULL
   AND reviewed_by IS NOT NULL
   AND reviewed_by IS DISTINCT FROM submitted_by;

COMMENT ON COLUMN public.reimbursements.approval_threshold IS
  'Amount above which president/owner approval is also needed. Copied from organizations.settings.reimbursement_exec_threshold (default 250) at submission.';

-- ── 2. Reimbursements: threshold on insert ───────────────────────────────
CREATE OR REPLACE FUNCTION public.reimbursements_set_threshold()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw text;
  v_num numeric;
BEGIN
  SELECT o.settings ->> 'reimbursement_exec_threshold' INTO v_raw
    FROM public.organizations o WHERE o.id = NEW.org_id;
  IF v_raw IS NOT NULL AND v_raw ~ '^\s*[0-9]+(\.[0-9]+)?\s*$' THEN
    v_num := v_raw::numeric;
  ELSE
    v_num := 250;
  END IF;
  NEW.approval_threshold := v_num;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reimbursements_set_threshold() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reimbursements_set_threshold ON public.reimbursements;
CREATE TRIGGER reimbursements_set_threshold
  BEFORE INSERT ON public.reimbursements
  FOR EACH ROW EXECUTE FUNCTION public.reimbursements_set_threshold();

-- ── 3. Reimbursements: routing on update ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.reimbursements_enforce_routing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_threshold numeric := COALESCE(NEW.approval_threshold, 250);
  v_needs_president boolean := COALESCE(NEW.amount, 0) > COALESCE(NEW.approval_threshold, 250);
  v_has_receipt boolean := NULLIF(btrim(COALESCE(NEW.receipt_url, '')), '') IS NOT NULL;
  v_line_org uuid;
  v_line_event uuid;
  v_line_type text;
BEGIN
  -- Requester editing their own request (end-user session).
  IF v_actor IS NOT NULL AND v_actor = OLD.submitted_by THEN
    IF OLD.status::text NOT IN ('submitted', 'needs_info') THEN
      RAISE EXCEPTION 'This request is already %; it can no longer be edited.', OLD.status
        USING ERRCODE = '42501';
    END IF;
    IF NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
       OR NEW.event_id IS DISTINCT FROM OLD.event_id
       OR NEW.approval_threshold IS DISTINCT FROM OLD.approval_threshold
       OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
       OR NEW.treasurer_approved_at IS DISTINCT FROM OLD.treasurer_approved_at
       OR NEW.treasurer_approved_by IS DISTINCT FROM OLD.treasurer_approved_by
       OR NEW.president_approved_at IS DISTINCT FROM OLD.president_approved_at
       OR NEW.president_approved_by IS DISTINCT FROM OLD.president_approved_by
       OR NEW.advisor_approved_at IS DISTINCT FROM OLD.advisor_approved_at
       OR NOT (NEW.status = OLD.status OR (OLD.status::text = 'needs_info' AND NEW.status::text = 'submitted'))
    THEN
      RAISE EXCEPTION 'You can''t approve, pay or review your own reimbursement.' USING ERRCODE = '42501';
    END IF;
    IF NEW.amount IS DISTINCT FROM OLD.amount
       AND (OLD.treasurer_approved_at IS NOT NULL OR OLD.president_approved_at IS NOT NULL) THEN
      RAISE EXCEPTION 'The amount can''t change after an approval. Ask an officer to send it back first.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Amount is fixed once any approval is recorded or the request is approved/paid.
  IF NEW.amount IS DISTINCT FROM OLD.amount
     AND (OLD.status::text IN ('approved', 'paid')
          OR NEW.treasurer_approved_at IS NOT NULL OR NEW.president_approved_at IS NOT NULL) THEN
    RAISE EXCEPTION 'The amount can''t change after an approval.' USING ERRCODE = '23514';
  END IF;

  -- Budget line: changeable until paid; must be the event's or the chapter budget's expense line.
  IF NEW.budget_line_id IS DISTINCT FROM OLD.budget_line_id THEN
    IF OLD.status::text = 'paid' THEN
      RAISE EXCEPTION 'The budget line can''t change after the request is paid.' USING ERRCODE = '23514';
    END IF;
    IF NEW.budget_line_id IS NOT NULL THEN
      SELECT b.org_id, b.event_id, bl.type INTO v_line_org, v_line_event, v_line_type
        FROM public.budget_lines bl JOIN public.budgets b ON b.id = bl.budget_id
       WHERE bl.id = NEW.budget_line_id;
      IF v_line_org IS DISTINCT FROM NEW.org_id
         OR v_line_type IS DISTINCT FROM 'expense'
         OR (v_line_event IS NOT NULL AND v_line_event IS DISTINCT FROM NEW.event_id) THEN
        RAISE EXCEPTION 'That budget line isn''t an expense line of this event''s budget or the chapter budget.'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Sending back or rejecting clears approvals, so the request is approved again.
  IF NEW.status::text IN ('needs_info', 'rejected') AND NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.treasurer_approved_at := NULL;
    NEW.treasurer_approved_by := NULL;
    NEW.president_approved_at := NULL;
    NEW.president_approved_by := NULL;
    RETURN NEW;
  END IF;

  -- A new treasurer approval.
  IF NEW.treasurer_approved_at IS NOT NULL AND OLD.treasurer_approved_at IS NULL THEN
    IF v_actor IS NOT NULL THEN
      NEW.treasurer_approved_by := v_actor;
      IF NOT public.org_role_in(NEW.org_id, ARRAY['owner', 'president', 'vice_president', 'treasurer']) THEN
        RAISE EXCEPTION 'Treasurer approval must come from the treasurer, president, vice president or owner.'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.treasurer_approved_by IS NULL THEN
      RAISE EXCEPTION 'An approval must record who gave it.' USING ERRCODE = '23514';
    END IF;
    IF NEW.treasurer_approved_by = NEW.submitted_by THEN
      RAISE EXCEPTION 'You can''t approve your own reimbursement.' USING ERRCODE = '42501';
    END IF;
    IF NOT v_has_receipt THEN
      RAISE EXCEPTION 'Add a receipt before approving.' USING ERRCODE = '23514';
    END IF;
  END IF;

  -- A new president approval.
  IF NEW.president_approved_at IS NOT NULL AND OLD.president_approved_at IS NULL THEN
    IF v_actor IS NOT NULL THEN
      NEW.president_approved_by := v_actor;
      IF NOT public.org_role_in(NEW.org_id, ARRAY['owner', 'president']) THEN
        RAISE EXCEPTION 'President approval must come from the president or the chapter owner.'
          USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.president_approved_by IS NULL THEN
      RAISE EXCEPTION 'An approval must record who gave it.' USING ERRCODE = '23514';
    END IF;
    IF NEW.president_approved_by = NEW.submitted_by THEN
      RAISE EXCEPTION 'You can''t approve your own reimbursement.' USING ERRCODE = '42501';
    END IF;
    IF NOT v_has_receipt THEN
      RAISE EXCEPTION 'Add a receipt before approving.' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.treasurer_approved_by IS NOT NULL
     AND NEW.treasurer_approved_by = NEW.president_approved_by
     AND (NEW.treasurer_approved_by IS DISTINCT FROM OLD.treasurer_approved_by
          OR NEW.president_approved_by IS DISTINCT FROM OLD.president_approved_by) THEN
    RAISE EXCEPTION 'Treasurer and president approvals must come from two different people.' USING ERRCODE = '42501';
  END IF;

  -- Moving to approved: every required approval, a receipt, not the requester.
  IF NEW.status::text = 'approved' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NOT v_has_receipt THEN
      RAISE EXCEPTION 'Add a receipt before approving.' USING ERRCODE = '23514';
    END IF;
    IF NEW.treasurer_approved_at IS NULL THEN
      RAISE EXCEPTION 'Treasurer approval is required before this request is approved.' USING ERRCODE = '23514';
    END IF;
    IF v_needs_president AND NEW.president_approved_at IS NULL THEN
      RAISE EXCEPTION 'Requests over $% also need president approval.', v_threshold USING ERRCODE = '23514';
    END IF;
    IF (v_actor IS NOT NULL AND v_actor = NEW.submitted_by)
       OR NEW.reviewed_by = NEW.submitted_by THEN
      RAISE EXCEPTION 'You can''t approve your own reimbursement.' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Moving to paid: only from approved; a partial approval record must be complete.
  IF NEW.status::text = 'paid' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF OLD.status::text <> 'approved' THEN
      RAISE EXCEPTION 'Only approved requests can be marked paid.' USING ERRCODE = '23514';
    END IF;
    IF (NEW.treasurer_approved_at IS NOT NULL OR NEW.president_approved_at IS NOT NULL)
       AND (NEW.treasurer_approved_at IS NULL OR (v_needs_president AND NEW.president_approved_at IS NULL)) THEN
      RAISE EXCEPTION 'This request is missing a required approval and can''t be paid yet.' USING ERRCODE = '23514';
    END IF;
    IF v_actor IS NOT NULL AND v_actor = NEW.submitted_by THEN
      RAISE EXCEPTION 'You can''t mark your own reimbursement paid.' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reimbursements_enforce_routing() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reimbursements_enforce_routing ON public.reimbursements;
CREATE TRIGGER reimbursements_enforce_routing
  BEFORE UPDATE ON public.reimbursements
  FOR EACH ROW EXECUTE FUNCTION public.reimbursements_enforce_routing();

-- Requesters can update their own submitted / needs-info request (the trigger
-- limits which columns: receipt, description, category, amount, budget line,
-- and needs_info → submitted).
DROP POLICY IF EXISTS reimbursements_submitter_update ON public.reimbursements;
CREATE POLICY reimbursements_submitter_update ON public.reimbursements FOR UPDATE TO authenticated
  USING (
    public.is_org_member(org_id)
    AND submitted_by = (SELECT auth.uid())
    AND status::text IN ('submitted', 'needs_info')
  )
  WITH CHECK (
    public.is_org_member(org_id)
    AND submitted_by = (SELECT auth.uid())
    AND status::text IN ('submitted', 'needs_info')
  );

-- ── 4. Housing assignments ───────────────────────────────────────────────
ALTER TABLE public.housing_assignments
  ADD COLUMN IF NOT EXISTS org_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS rent_amount numeric(12,2),
  ADD COLUMN IF NOT EXISTS rent_period text NOT NULL DEFAULT 'monthly',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.housing_assignments ha
   SET org_id = r.org_id
  FROM public.housing_rooms r
 WHERE r.id = ha.room_id AND ha.org_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_housing_assignments_org ON public.housing_assignments(org_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'housing_assignments_rent_period_check') THEN
    ALTER TABLE public.housing_assignments
      ADD CONSTRAINT housing_assignments_rent_period_check CHECK (rent_period IN ('monthly', 'semester'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'housing_assignments_rent_amount_check') THEN
    ALTER TABLE public.housing_assignments
      ADD CONSTRAINT housing_assignments_rent_amount_check CHECK (rent_amount IS NULL OR rent_amount >= 0);
  END IF;
  -- NOT VALID: existing rows are not checked, new and changed rows are.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'housing_assignments_move_dates_check') THEN
    ALTER TABLE public.housing_assignments
      ADD CONSTRAINT housing_assignments_move_dates_check
      CHECK (move_out IS NULL OR move_in IS NULL OR move_out >= move_in) NOT VALID;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.housing_assignments_sync_org()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  SELECT r.org_id INTO NEW.org_id FROM public.housing_rooms r WHERE r.id = NEW.room_id;
  IF NEW.org_id IS NULL THEN
    RAISE EXCEPTION 'Room not found' USING ERRCODE = '23503';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.member_profiles mp WHERE mp.id = NEW.member_id AND mp.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'That member is not in this chapter' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.housing_assignments_sync_org() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS housing_assignments_sync_org ON public.housing_assignments;
CREATE TRIGGER housing_assignments_sync_org
  BEFORE INSERT OR UPDATE OF room_id, member_id, move_in, move_out, rent_amount, rent_period, rent_due_day, deposit_paid
  ON public.housing_assignments
  FOR EACH ROW EXECUTE FUNCTION public.housing_assignments_sync_org();

-- ── 5. Rent charges in payments ──────────────────────────────────────────
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS housing_assignment_id uuid REFERENCES public.housing_assignments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rent_period text;

-- housing_assignment_id is indexed by the unique index below (leading column).
-- One charge per assignment per period ("2027-02" or "term:2027-01-01").
-- Rows without an assignment (every other charge) have NULLs and never collide.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_housing_rent_period
  ON public.payments(housing_assignment_id, rent_period);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_rent_period_check') THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_rent_period_check CHECK (
        rent_period IS NULL OR rent_period ~ '^([0-9]{4}-[0-9]{2}|term:[0-9]{4}-[0-9]{2}-[0-9]{2})$'
      );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.payments_check_housing_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.housing_assignment_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.housing_assignment_id IS NOT DISTINCT FROM OLD.housing_assignment_id
     AND NEW.member_id IS NOT DISTINCT FROM OLD.member_id
     AND NEW.org_id IS NOT DISTINCT FROM OLD.org_id THEN
    RETURN NEW;
  END IF;
  IF NEW.rent_period IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.housing_assignments ha
     WHERE ha.id = NEW.housing_assignment_id
       AND ha.org_id = NEW.org_id
       AND ha.member_id = NEW.member_id
  ) THEN
    RAISE EXCEPTION 'A rent charge must match its room assignment (chapter, member and period).'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.payments_check_housing_assignment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payments_check_housing_assignment ON public.payments;
CREATE TRIGGER payments_check_housing_assignment
  BEFORE INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.payments_check_housing_assignment();

-- ── 6. Maintenance requests (existing table, extended) ───────────────────
ALTER TABLE public.maintenance_requests
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS officer_note text,
  ADD COLUMN IF NOT EXISTS resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'maintenance_requests_photo_url_check') THEN
    ALTER TABLE public.maintenance_requests
      ADD CONSTRAINT maintenance_requests_photo_url_check
      CHECK (photo_url IS NULL OR (photo_url ~ '^https://' AND char_length(photo_url) <= 2000));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'maintenance_requests_description_len') THEN
    ALTER TABLE public.maintenance_requests
      ADD CONSTRAINT maintenance_requests_description_len CHECK (char_length(description) <= 4000) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'maintenance_requests_officer_note_len') THEN
    ALTER TABLE public.maintenance_requests
      ADD CONSTRAINT maintenance_requests_officer_note_len
      CHECK (officer_note IS NULL OR char_length(officer_note) <= 2000);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_maintenance_requests_resolved_by ON public.maintenance_requests(resolved_by);

CREATE OR REPLACE FUNCTION public.maintenance_requests_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.room_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.housing_rooms r WHERE r.id = NEW.room_id AND r.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'That room is not in this chapter' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
    IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by THEN
      RAISE EXCEPTION 'A request can''t move to another chapter or requester' USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF NEW.status IN ('resolved', 'closed') THEN
        NEW.resolved_at := COALESCE(NEW.resolved_at, now());
        NEW.resolved_by := COALESCE((SELECT auth.uid()), NEW.resolved_by);
      ELSE
        NEW.resolved_at := NULL;
        NEW.resolved_by := NULL;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.maintenance_requests_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS maintenance_requests_guard ON public.maintenance_requests;
CREATE TRIGGER maintenance_requests_guard
  BEFORE INSERT OR UPDATE ON public.maintenance_requests
  FOR EACH ROW EXECUTE FUNCTION public.maintenance_requests_guard();

-- Replace every existing policy (016 let any member read every request; 077
-- may have renamed or merged them).
DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'maintenance_requests' LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.maintenance_requests', p.policyname);
  END LOOP;
END $$;

ALTER TABLE public.maintenance_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY maintenance_requests_select ON public.maintenance_requests FOR SELECT TO authenticated
  USING (
    public.is_org_officer(org_id)
    OR (public.is_org_member(org_id) AND submitted_by = (SELECT auth.uid()))
  );
CREATE POLICY maintenance_requests_insert ON public.maintenance_requests FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_member(org_id)
    AND submitted_by = (SELECT auth.uid())
    AND status = 'open'
    AND resolved_at IS NULL
    AND resolved_by IS NULL
    AND officer_note IS NULL
  );
CREATE POLICY maintenance_requests_update ON public.maintenance_requests FOR UPDATE TO authenticated
  USING (public.is_org_officer(org_id))
  WITH CHECK (public.is_org_officer(org_id));
CREATE POLICY maintenance_requests_delete ON public.maintenance_requests FOR DELETE TO authenticated
  USING (public.is_org_admin(org_id));

-- ── 7. Older foreign keys touched here ───────────────────────────────────
-- 077 indexed every unindexed foreign key in production, so these usually
-- exist already; add one only where a column still has no index leading with it.
DO $$
DECLARE
  t record;
  v_has boolean;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('reimbursements', 'submitted_by'),
    ('reimbursements', 'reviewed_by'),
    ('reimbursements', 'event_id'),
    ('housing_rooms', 'org_id'),
    ('housing_assignments', 'room_id'),
    ('housing_assignments', 'member_id'),
    ('maintenance_requests', 'org_id'),
    ('maintenance_requests', 'room_id'),
    ('maintenance_requests', 'submitted_by')
  ) AS v(tbl, col) LOOP
    SELECT EXISTS (
      SELECT 1
        FROM pg_index i
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
       WHERE i.indrelid = format('public.%I', t.tbl)::regclass
         AND a.attname = t.col
    ) INTO v_has;
    IF NOT v_has THEN
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (%I)', 'idx_087_' || t.tbl || '_' || t.col, t.tbl, t.col);
    END IF;
  END LOOP;
END $$;
