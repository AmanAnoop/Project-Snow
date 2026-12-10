-- 075: server-side risk approval, private hardship requests, one source for names.
-- Additive and re-runnable. Needs 063 (is_org_*) and 066 (org_role_in).

-- ─────────────────────────────────────────────────────────────
-- 1. Risk approval is enforced in the database.
--    Same rule as lib/risk-config.ts `riskApprovalBlockers`:
--    always guest ratio, security, emergency, food & water; for alcohol
--    events also alcohol policy, transportation, sober monitors, and at
--    least one named monitor in metadata. Phase 4 replaces this with the
--    template model; this guard keeps working until then.
-- ─────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.risk_checklist_blockers(p public.risk_checklists)
RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_alcohol boolean := coalesce((p.metadata -> 'context' ->> 'alcohol')::boolean, false);
  v_monitors int := 0;
  v_out text[] := '{}';
BEGIN
  IF p.event_id IS NOT NULL THEN
    SELECT v_alcohol OR coalesce(e.alcohol, false) INTO v_alcohol
    FROM public.events e WHERE e.id = p.event_id;
    v_alcohol := coalesce(v_alcohol, false);
  END IF;

  IF NOT coalesce(p.guest_ratio_checked, false) THEN v_out := array_append(v_out, 'Guest ratio within limits'); END IF;
  IF NOT coalesce(p.security_plan, false) THEN v_out := array_append(v_out, 'Security/door plan confirmed'); END IF;
  IF NOT coalesce(p.emergency_plan, false) THEN v_out := array_append(v_out, 'Emergency action plan ready'); END IF;
  IF NOT coalesce(p.food_water_plan, false) THEN v_out := array_append(v_out, 'Food and water available'); END IF;

  IF v_alcohol THEN
    IF NOT coalesce(p.alcohol_policy, false) THEN v_out := array_append(v_out, 'Alcohol policy checklist completed'); END IF;
    IF NOT coalesce(p.transportation_plan, false) THEN v_out := array_append(v_out, 'Transportation plan in place'); END IF;
    IF NOT coalesce(p.sober_monitors_assigned, false) THEN v_out := array_append(v_out, 'Sober monitors assigned'); END IF;
    IF jsonb_typeof(p.metadata -> 'monitorIds') = 'array' THEN
      v_monitors := v_monitors + jsonb_array_length(p.metadata -> 'monitorIds');
    END IF;
    IF jsonb_typeof(p.metadata -> 'sober_monitor_ids') = 'array' THEN
      v_monitors := v_monitors + jsonb_array_length(p.metadata -> 'sober_monitor_ids');
    END IF;
    IF v_monitors < 1 THEN v_out := array_append(v_out, 'At least one named sober monitor'); END IF;
  END IF;

  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_risk_checklists_enforce_approval()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_blockers text[];
BEGIN
  IF coalesce(NEW.approved, false)
     AND (TG_OP = 'INSERT' OR NOT coalesce(OLD.approved, false)) THEN
    v_blockers := public.risk_checklist_blockers(NEW);
    IF array_length(v_blockers, 1) > 0 THEN
      RAISE EXCEPTION 'Can''t approve yet. Still needed: %.', array_to_string(v_blockers, ', ')
        USING ERRCODE = 'P0001';
    END IF;
    NEW.approved_by := coalesce(NEW.approved_by, (SELECT auth.uid()));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS risk_checklists_enforce_approval ON public.risk_checklists;
CREATE TRIGGER risk_checklists_enforce_approval
  BEFORE INSERT OR UPDATE OF approved, alcohol_policy, sober_monitors_assigned, guest_ratio_checked,
    transportation_plan, security_plan, emergency_plan, food_water_plan, metadata
  ON public.risk_checklists
  FOR EACH ROW EXECUTE FUNCTION public.trg_risk_checklists_enforce_approval();

-- An event can only be marked risk-approved when an approved checklist exists for it.
CREATE OR REPLACE FUNCTION public.trg_events_enforce_risk_approval()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF coalesce(NEW.risk_approved, false)
     AND (TG_OP = 'INSERT' OR NOT coalesce(OLD.risk_approved, false)) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.risk_checklists rc
      WHERE rc.event_id = NEW.id AND rc.approved
    ) THEN
      RAISE EXCEPTION 'This event has no approved risk checklist yet.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS events_enforce_risk_approval ON public.events;
CREATE TRIGGER events_enforce_risk_approval
  BEFORE INSERT OR UPDATE OF risk_approved ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.trg_events_enforce_risk_approval();

REVOKE ALL ON FUNCTION public.trg_risk_checklists_enforce_approval() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_events_enforce_risk_approval() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.risk_checklist_blockers(public.risk_checklists) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.risk_checklist_blockers(public.risk_checklists) TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_risk_checklists_event ON public.risk_checklists(event_id);

-- ─────────────────────────────────────────────────────────────
-- 2. Hardship requests: only the requester, the treasurer and the
--    president (and owners) can see them. Only those officers decide.
-- ─────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS "hardship_org_members_select" ON public.hardship_requests;
DROP POLICY IF EXISTS "hardship_member_own_select" ON public.hardship_requests;
DROP POLICY IF EXISTS "hardship_officer_select" ON public.hardship_requests;
DROP POLICY IF EXISTS "hardship_select" ON public.hardship_requests;
CREATE POLICY "hardship_select" ON public.hardship_requests
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.org_role_in(org_id, ARRAY['owner', 'president', 'treasurer'])
  );

DROP POLICY IF EXISTS "hardship_members_insert" ON public.hardship_requests;
CREATE POLICY "hardship_members_insert" ON public.hardship_requests
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.is_org_member(org_id));

DROP POLICY IF EXISTS "hardship_treasurer_update" ON public.hardship_requests;
CREATE POLICY "hardship_treasurer_update" ON public.hardship_requests
  FOR UPDATE TO authenticated
  USING (public.org_role_in(org_id, ARRAY['owner', 'president', 'treasurer']))
  WITH CHECK (public.org_role_in(org_id, ARRAY['owner', 'president', 'treasurer']));

-- Tasks created for hardship requests were readable by the whole chapter.
-- Cancel them and remove anything personal (title, description, assignee).
UPDATE public.tasks
SET status = 'cancelled',
    title = 'Dues assistance request (moved to Payments)',
    description = NULL,
    assignee_name = NULL
WHERE 'hardship' = ANY (tags)
  AND (status <> 'cancelled' OR title <> 'Dues assistance request (moved to Payments)' OR description IS NOT NULL);

-- ─────────────────────────────────────────────────────────────
-- 3. One source for a person's name: profiles. Roster rows follow.
-- ─────────────────────────────────────────────────────────────

-- Backfill: keep any preferred name someone set on a roster row.
UPDATE public.profiles p
SET preferred_name = mp.preferred_name
FROM (
  SELECT DISTINCT ON (user_id) user_id, preferred_name
  FROM public.member_profiles
  WHERE user_id IS NOT NULL AND nullif(btrim(preferred_name), '') IS NOT NULL
  ORDER BY user_id, updated_at DESC NULLS LAST
) mp
WHERE p.id = mp.user_id
  AND nullif(btrim(p.preferred_name), '') IS NULL;

CREATE OR REPLACE FUNCTION public.trg_profiles_sync_member_names()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.member_profiles mp
  SET preferred_name = NEW.preferred_name,
      full_name = CASE WHEN nullif(btrim(NEW.full_name), '') IS NULL THEN mp.full_name ELSE NEW.full_name END
  WHERE mp.user_id = NEW.id
    AND (mp.preferred_name IS DISTINCT FROM NEW.preferred_name
         OR (nullif(btrim(NEW.full_name), '') IS NOT NULL AND mp.full_name IS DISTINCT FROM NEW.full_name));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_sync_member_names ON public.profiles;
CREATE TRIGGER profiles_sync_member_names
  AFTER UPDATE OF full_name, preferred_name ON public.profiles
  FOR EACH ROW
  WHEN (OLD.full_name IS DISTINCT FROM NEW.full_name OR OLD.preferred_name IS DISTINCT FROM NEW.preferred_name)
  EXECUTE FUNCTION public.trg_profiles_sync_member_names();

REVOKE ALL ON FUNCTION public.trg_profiles_sync_member_names() FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.member_profiles.preferred_name IS
  'Copy of profiles.preferred_name for linked users (trigger profiles_sync_member_names). Edit the profile, not this column.';
