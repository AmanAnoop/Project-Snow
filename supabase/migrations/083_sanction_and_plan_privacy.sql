-- 083: events can't go ahead unsanctioned; payment plans are private.
-- Additive and re-runnable.
--
-- 1. An event that needs sanction (alcohol, off campus, more than 100 guests,
--    retreat/travel/tournament, or marked high/critical risk) stays a hidden
--    draft until its risk checklist is approved. High-risk approval needs the
--    President (migration 079), so nobody below President can let such an
--    event go ahead. Approval publishes it; losing approval (an item
--    un-checked, an approval withdrawn, the risk raised) hides it again.
-- 2. Drafts are visible to officers and the creator only, and nobody can RSVP
--    to a draft.
-- 3. New required risk items or a higher risk tier reopen an approved checklist.
-- 4. Payment plans: only finance officers and the member whose charge it is
--    can see them; only finance officers can change them. (They were readable
--    by every member and writable by every officer.)

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS awaiting_risk_approval boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.event_needs_sanction(e public.events)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(e.alcohol, false)
    OR coalesce(e.off_campus, false)
    OR coalesce(e.expected_attendance, 0) > 100
    OR e.type::text IN ('retreat', 'travel', 'tournament')
    OR coalesce(e.risk_level, 'low') IN ('high', 'critical');
$$;
REVOKE ALL ON FUNCTION public.event_needs_sanction(public.events) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_needs_sanction(public.events) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.trg_events_hold_until_sanctioned()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF public.event_needs_sanction(NEW) AND NOT coalesce(NEW.risk_approved, false) THEN
    -- Hold it: a hidden draft until approved.
    IF NEW.status NOT IN ('draft', 'cancelled', 'past') THEN
      NEW.status := 'draft';
      NEW.awaiting_risk_approval := true;
    END IF;
  ELSIF coalesce(NEW.risk_approved, false) AND NEW.awaiting_risk_approval THEN
    -- Approved: publish what was being held.
    IF NEW.status = 'draft' THEN NEW.status := 'upcoming'; END IF;
    NEW.awaiting_risk_approval := false;
  ELSIF NOT public.event_needs_sanction(NEW) AND NEW.awaiting_risk_approval THEN
    -- No longer needs sanction (e.g. alcohol removed): release it.
    IF NEW.status = 'draft' THEN NEW.status := 'upcoming'; END IF;
    NEW.awaiting_risk_approval := false;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS events_hold_until_sanctioned ON public.events;
-- Runs after events_enforce_risk_approval (alphabetical), so an approval that
-- the 075 guard allows is what publishes the event.
CREATE TRIGGER events_hold_until_sanctioned
  BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.trg_events_hold_until_sanctioned();
REVOKE ALL ON FUNCTION public.trg_events_hold_until_sanctioned() FROM PUBLIC, anon, authenticated;

-- Hold upcoming events that need sanction and aren't approved yet.
UPDATE public.events e
SET status = 'draft', awaiting_risk_approval = true
WHERE e.status IN ('upcoming', 'live')
  AND coalesce(e.ends_at, e.starts_at + interval '4 hours') > now()
  AND NOT coalesce(e.risk_approved, false)
  AND public.event_needs_sanction(e);

-- Drafts: officers and the creator only.
DROP POLICY IF EXISTS "events_member_select" ON public.events;
CREATE POLICY "events_member_select" ON public.events FOR SELECT
  USING (
    public.is_org_member(org_id)
    AND (status <> 'draft' OR public.is_org_officer(org_id) OR created_by = (SELECT auth.uid()))
  );

-- No RSVPs to a draft (members); officers can still add people.
CREATE OR REPLACE FUNCTION public.trg_event_rsvps_not_draft()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_status text; v_org uuid;
BEGIN
  SELECT e.status, e.org_id INTO v_status, v_org FROM public.events e WHERE e.id = NEW.event_id;
  IF v_status = 'draft' AND (SELECT auth.uid()) IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = v_org AND om.user_id = (SELECT auth.uid())
      AND om.status::text NOT IN ('removed', 'pending_invite')
      AND om.role::text NOT IN ('general_member', 'alumni', 'parent', 'player')
  ) THEN
    RAISE EXCEPTION 'This event isn''t open for RSVPs yet.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS event_rsvps_not_draft ON public.event_rsvps;
CREATE TRIGGER event_rsvps_not_draft BEFORE INSERT ON public.event_rsvps
  FOR EACH ROW EXECUTE FUNCTION public.trg_event_rsvps_not_draft();
REVOKE ALL ON FUNCTION public.trg_event_rsvps_not_draft() FROM PUBLIC, anon, authenticated;

-- New required items (e.g. after alcohol is turned on) reopen an approval.
DROP TRIGGER IF EXISTS risk_checklist_items_reopen_insert ON public.risk_checklist_items;
CREATE TRIGGER risk_checklist_items_reopen_insert AFTER INSERT ON public.risk_checklist_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_risk_reopen();

-- A higher tier (low → high needs the President) reopens an approval.
CREATE OR REPLACE FUNCTION public.trg_risk_checklists_tier_reopen()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rc public.risk_checklists;
BEGIN
  -- AFTER the update, so the approvals needed are worked out from the new tier.
  SELECT * INTO v_rc FROM public.risk_checklists WHERE id = NEW.id;
  IF v_rc.template_model AND v_rc.approved AND NEW.tier IS DISTINCT FROM OLD.tier
     AND coalesce(array_length(public.risk_checklist_blockers(v_rc), 1), 0) > 0 THEN
    UPDATE public.risk_checklists SET approved = false WHERE id = NEW.id;
    IF v_rc.event_id IS NOT NULL THEN
      UPDATE public.events SET risk_approved = false WHERE id = v_rc.event_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS risk_checklists_tier_reopen ON public.risk_checklists;
CREATE TRIGGER risk_checklists_tier_reopen AFTER UPDATE OF tier ON public.risk_checklists
  FOR EACH ROW EXECUTE FUNCTION public.trg_risk_checklists_tier_reopen();
REVOKE ALL ON FUNCTION public.trg_risk_checklists_tier_reopen() FROM PUBLIC, anon, authenticated;

-- Payment plans: finance officers and the member whose charge it is.
DROP POLICY IF EXISTS "payment_plans_org_read" ON public.payment_plans;
DROP POLICY IF EXISTS "payment_plans_officer_write" ON public.payment_plans;
DROP POLICY IF EXISTS payment_plans_select ON public.payment_plans;
CREATE POLICY payment_plans_select ON public.payment_plans FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.id = payment_id
      AND (public.is_org_finance_officer(p.org_id)
           OR EXISTS (SELECT 1 FROM public.member_profiles mp WHERE mp.id = p.member_id AND mp.user_id = (SELECT auth.uid())))
  ));
DROP POLICY IF EXISTS payment_plans_write ON public.payment_plans;
CREATE POLICY payment_plans_write ON public.payment_plans FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.payments p WHERE p.id = payment_id AND public.is_org_finance_officer(p.org_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.payments p WHERE p.id = payment_id AND public.is_org_finance_officer(p.org_id)));
CREATE INDEX IF NOT EXISTS idx_payment_plans_payment ON public.payment_plans(payment_id);

COMMENT ON COLUMN public.events.awaiting_risk_approval IS
  'Held as a draft because it needs risk sanction; approval publishes it (trigger events_hold_until_sanctioned).';
