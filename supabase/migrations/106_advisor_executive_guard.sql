-- Match the position delegation limit on the older membership write path.
-- Ownership changes still go through the earlier, stricter owner trigger.
CREATE OR REPLACE FUNCTION public.protect_advisor_executive_changes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_end_user_session()
     OR (NEW.role IS NOT DISTINCT FROM OLD.role AND NEW.status IS NOT DISTINCT FROM OLD.status)
     OR public.org_role(OLD.org_id) IS DISTINCT FROM 'advisor'
     OR (OLD.user_id = auth.uid() AND NEW.status::text = 'removed') THEN
    RETURN NEW;
  END IF;
  IF public.position_manager_role(OLD.org_id) IS NULL THEN
    RAISE EXCEPTION 'You cannot change membership roles or status.' USING ERRCODE = '42501';
  END IF;
  IF OLD.role IN ('president', 'vice_president') OR NEW.role IN ('president', 'vice_president') THEN
    RAISE EXCEPTION 'Only the owner or president can change executive roles.' USING ERRCODE = '42501';
  END IF;
  -- Match the base-role status gate in effective_permissions. Former
  -- members cannot hold live seats, but some statuses still have role access.
  IF EXISTS (
    SELECT 1 FROM public.role_permissions r
    JOIN public.permissions p ON p.key = r.permission
    WHERE (r.role = OLD.role AND public.is_role_position_key(OLD.role)
      AND OLD.status::text NOT IN ('removed', 'pending_invite', 'suspended') AND p.sensitive)
    OR (r.role = NEW.role AND public.is_role_position_key(NEW.role)
      AND NEW.status::text NOT IN ('removed', 'pending_invite', 'suspended')
      AND (p.sensitive OR NOT public.has_permission(OLD.org_id, p.key)))
  ) THEN
    RAISE EXCEPTION 'An advisor can only fill ordinary positions using permissions they hold.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_advisor_executive_changes() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_protect_advisor_executive_changes ON public.org_members;
CREATE TRIGGER trg_protect_advisor_executive_changes
  BEFORE UPDATE OF role, status ON public.org_members
  FOR EACH ROW EXECUTE FUNCTION public.protect_advisor_executive_changes();

-- Members can still write their normal timeline entries. Security log entries
-- for permission changes can only come from the checked functions and triggers.
DROP POLICY IF EXISTS activity_permission_audit_guard ON public.activity_events;
CREATE POLICY activity_permission_audit_guard ON public.activity_events
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (entity_type <> 'position' AND action NOT IN ('access_granted', 'access_ended'));
