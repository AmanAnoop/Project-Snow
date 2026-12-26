-- 233: a shared workspace belongs to the event officers of its two chapters.
--
-- Access is worked out each time from the proposal, so nothing is remembered:
-- it needs manage_events today in one of the two chapters, and a proposal that
-- is still accepted. It ends when a membership or seat ends, or when either
-- chapter withdraws (declined or cancelled). Safe to run twice.

-- ── 1. Who can open a workspace ──────────────────────────────
CREATE OR REPLACE FUNCTION public.can_use_interchapter_workspace(p_proposal_id uuid, p_org_ids uuid[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.interchapter_proposals p
    WHERE p.id = p_proposal_id
      AND p.status = 'accepted'
      AND p.proposing_org_id <> p.target_org_id
      -- Exactly the two chapters of the proposal, in either order.
      AND cardinality(p_org_ids) = 2
      AND p_org_ids @> ARRAY[p.proposing_org_id, p.target_org_id]
      AND (public.has_permission(p.proposing_org_id, 'manage_events')
        OR public.has_permission(p.target_org_id, 'manage_events'))
  );
$$;
REVOKE ALL ON FUNCTION public.can_use_interchapter_workspace(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_use_interchapter_workspace(uuid, uuid[]) TO authenticated, service_role;

DO $$
DECLARE
  pol record;
BEGIN
  -- Migrations 077 and 084 may have renamed or split the earlier policy.
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'interchapter_workspaces' AND permissive = 'PERMISSIVE'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.interchapter_workspaces', pol.policyname);
  END LOOP;
END;
$$;
CREATE POLICY interchapter_workspaces_event_officers ON public.interchapter_workspaces FOR ALL TO authenticated
  USING (public.can_use_interchapter_workspace(proposal_id, org_ids))
  WITH CHECK (public.can_use_interchapter_workspace(proposal_id, org_ids));

-- ── 2. What counts as accepted ───────────────────────────────
-- The chapter that was asked says yes. If it suggests changes instead, the
-- chapter that proposed answers those. Either chapter can still withdraw.
CREATE OR REPLACE FUNCTION public.interchapter_proposal_answer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_answers uuid;
BEGIN
  IF NOT public.is_end_user_session() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending';
    RETURN NEW;
  END IF;
  IF NEW.proposing_org_id IS DISTINCT FROM OLD.proposing_org_id OR NEW.target_org_id IS DISTINCT FROM OLD.target_org_id THEN
    RAISE EXCEPTION 'A proposal stays between the same two chapters.' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('accepted', 'counter_proposed') THEN
    v_answers := CASE WHEN OLD.status = 'counter_proposed' THEN OLD.proposing_org_id ELSE OLD.target_org_id END;
    IF NOT public.has_permission(v_answers, 'manage_events') THEN
      RAISE EXCEPTION 'The other chapter has to answer this proposal.' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interchapter_proposal_answer() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS interchapter_proposal_answer ON public.interchapter_proposals;
CREATE TRIGGER interchapter_proposal_answer BEFORE INSERT OR UPDATE ON public.interchapter_proposals
  FOR EACH ROW EXECUTE FUNCTION public.interchapter_proposal_answer();
