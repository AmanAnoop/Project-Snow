-- 318: the facts an approval rests on stay as they were recorded.
--
-- reimbursements_enforce_routing (087) asks for a receipt, an approver who is
-- not the requester, and two different people above the chapter's limit. This
-- keeps what it compares: who asked, for which chapter, the limit the request
-- was sent under, and who gave each approval and when. Approvals are cleared
-- only by sending a request back or rejecting it, which a paid one no longer
-- allows. An approved or paid request keeps its receipt.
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
  -- reimbursements_enforce_routing has already cleared the approvals here.
  v_sent_back boolean := NEW.status::text IN ('needs_info', 'rejected') AND NEW.status IS DISTINCT FROM OLD.status;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN RETURN NEW; END IF;

  IF OLD.status::text = 'paid' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'This request is already paid.' USING ERRCODE = '42501';
  END IF;

  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR v_requester_changed
     OR NEW.approval_threshold IS DISTINCT FROM OLD.approval_threshold THEN
    RAISE EXCEPTION 'The requester, chapter and approval limit of a request can''t change.' USING ERRCODE = '42501';
  END IF;

  -- A recorded approval stays as it is: when it was given, and by whom.
  IF NOT v_sent_back AND (
     (OLD.treasurer_approved_at IS NOT NULL AND (NEW.treasurer_approved_at IS DISTINCT FROM OLD.treasurer_approved_at OR v_treasurer_changed))
     OR (OLD.president_approved_at IS NOT NULL AND (NEW.president_approved_at IS DISTINCT FROM OLD.president_approved_at OR v_president_changed))) THEN
    RAISE EXCEPTION 'A recorded approval can''t be changed. Send the request back to have it approved again.' USING ERRCODE = '42501';
  END IF;

  IF OLD.status::text IN ('approved', 'paid') AND NOT v_sent_back AND NEW.receipt_url IS DISTINCT FROM OLD.receipt_url THEN
    RAISE EXCEPTION 'The receipt of an approved request can''t be changed.' USING ERRCODE = '42501';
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
