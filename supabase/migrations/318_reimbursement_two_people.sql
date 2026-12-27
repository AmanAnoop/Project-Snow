-- 318: the facts an approval rests on stay as they were recorded.
--
-- reimbursements_enforce_routing (087) asks for a receipt, an approver who is
-- not the requester, and two different people above the chapter's limit. This
-- keeps what it compares: who asked, for which chapter, the limit the request
-- was sent under, and who gave each approval.
--
-- It applies to signed-in people. The server and a deleted account (which
-- empties the person's id) are not affected. Safe to run twice.
CREATE OR REPLACE FUNCTION public.reimbursements_keep_approval_facts()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  -- A person's id may only be emptied, and only because their account is gone.
  v_requester_changed boolean := NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
    AND (NEW.submitted_by IS NOT NULL OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.submitted_by));
  v_treasurer_changed boolean := NEW.treasurer_approved_by IS DISTINCT FROM OLD.treasurer_approved_by
    AND (NEW.treasurer_approved_by IS NOT NULL OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.treasurer_approved_by));
  v_president_changed boolean := NEW.president_approved_by IS DISTINCT FROM OLD.president_approved_by
    AND (NEW.president_approved_by IS NOT NULL OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = OLD.president_approved_by));
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN NEW; END IF;

  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR v_requester_changed
     OR NEW.approval_threshold IS DISTINCT FROM OLD.approval_threshold THEN
    RAISE EXCEPTION 'The requester, chapter and approval limit of a request can''t change.' USING ERRCODE = '42501';
  END IF;

  -- A new approval is recorded, and sending a request back clears both. An
  -- approval that stays keeps the person who gave it.
  IF (OLD.treasurer_approved_at IS NOT NULL AND NEW.treasurer_approved_at IS NOT NULL AND v_treasurer_changed)
     OR (OLD.president_approved_at IS NOT NULL AND NEW.president_approved_at IS NOT NULL AND v_president_changed) THEN
    RAISE EXCEPTION 'An approval stays with the person who gave it.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reimbursements_keep_approval_facts() FROM PUBLIC, anon, authenticated;

-- Runs after reimbursements_enforce_routing (triggers run by name), which fills in the approver.
DROP TRIGGER IF EXISTS reimbursements_keep_approval_facts ON public.reimbursements;
CREATE TRIGGER reimbursements_keep_approval_facts
  BEFORE UPDATE ON public.reimbursements
  FOR EACH ROW EXECUTE FUNCTION public.reimbursements_keep_approval_facts();
