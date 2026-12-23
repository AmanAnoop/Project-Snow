-- 095: who may change chapter settings.
--
-- Any of 20 officer roles could update the organizations row directly,
-- including settings.reimbursement_exec_threshold (the $250 limit above which
-- the president must also approve). Now:
--   * owner, president, vice president and advisor may change the row;
--   * only owner and president may change the reimbursement limit.
-- is_org_admin is left alone on purpose: it also controls member roles.
-- The rules from 063 (platform fields, invite code, join link) still apply.
-- Additive and safe to run twice.

DO $$
DECLARE
  pol record;
BEGIN
  -- Policies are OR-ed, so an older one under any name would keep the hole open.
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'organizations'
      AND cmd = 'UPDATE' AND permissive = 'PERMISSIVE'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.organizations', pol.policyname);
  END LOOP;
END;
$$;

CREATE POLICY organizations_settings_update ON public.organizations FOR UPDATE TO authenticated
  USING (public.org_role_in(id, ARRAY['owner', 'president', 'vice_president', 'advisor']))
  WITH CHECK (public.org_role_in(id, ARRAY['owner', 'president', 'vice_president', 'advisor']));

CREATE OR REPLACE FUNCTION public.protect_reimbursement_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.is_end_user_session()
     AND (NEW.settings -> 'reimbursement_exec_threshold')
         IS DISTINCT FROM (OLD.settings -> 'reimbursement_exec_threshold')
     AND NOT public.org_role_in(OLD.id, ARRAY['owner', 'president'])
  THEN
    RAISE EXCEPTION 'Only the owner or president can change the reimbursement limit.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_reimbursement_limit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_reimbursement_limit ON public.organizations;
CREATE TRIGGER trg_protect_reimbursement_limit
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.protect_reimbursement_limit();
