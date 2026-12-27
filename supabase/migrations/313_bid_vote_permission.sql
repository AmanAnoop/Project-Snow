-- 313: bid votes are run by whoever manages recruitment.
--
-- Opening, closing and cancelling a vote, and seeing the counts, ask for
-- manage_recruitment instead of naming three roles. Those roles (owner,
-- president, recruitment chair) are exactly the ones that hold it, and a seat
-- can hold it too. Who may vote, and that a ballot is seen only by the person
-- who cast it, are unchanged. Safe to run twice.
DROP POLICY IF EXISTS pnm_bid_votes_select ON public.pnm_bid_votes;
CREATE POLICY pnm_bid_votes_select ON public.pnm_bid_votes FOR SELECT TO authenticated
  USING (
    public.has_permission(org_id, 'manage_recruitment')
    OR (status = 'open' AND public.pnm_bid_can_vote(org_id, eligibility))
  );
DROP POLICY IF EXISTS pnm_bid_votes_insert ON public.pnm_bid_votes;
CREATE POLICY pnm_bid_votes_insert ON public.pnm_bid_votes FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_recruitment') AND opened_by = (SELECT auth.uid()));
DROP POLICY IF EXISTS pnm_bid_votes_update ON public.pnm_bid_votes;
CREATE POLICY pnm_bid_votes_update ON public.pnm_bid_votes FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_recruitment'))
  WITH CHECK (public.has_permission(org_id, 'manage_recruitment'));

-- The function from 086 with that one check changed: counts, never who voted what.
CREATE OR REPLACE FUNCTION public.pnm_bid_vote_counts(p_vote_id uuid)
RETURNS TABLE (yes_votes int, no_votes int, abstain_votes int, eligible_voters int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_org uuid;
  v_eligibility text;
BEGIN
  SELECT bv.org_id, bv.eligibility INTO v_org, v_eligibility
  FROM public.pnm_bid_votes bv WHERE bv.id = p_vote_id;
  IF v_org IS NULL OR NOT public.has_permission(v_org, 'manage_recruitment') THEN
    RAISE EXCEPTION 'vote not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY
  SELECT
    (SELECT count(*) FROM public.pnm_bid_ballots b WHERE b.vote_id = p_vote_id AND b.choice = 'yes')::int,
    (SELECT count(*) FROM public.pnm_bid_ballots b WHERE b.vote_id = p_vote_id AND b.choice = 'no')::int,
    (SELECT count(*) FROM public.pnm_bid_ballots b WHERE b.vote_id = p_vote_id AND b.choice = 'abstain')::int,
    (SELECT count(*) FROM public.org_members m
      WHERE m.org_id = v_org
        AND public.pnm_bid_role_eligible(m.role::text, m.status::text, v_eligibility))::int;
END;
$$;
REVOKE ALL ON FUNCTION public.pnm_bid_vote_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pnm_bid_vote_counts(uuid) TO authenticated, service_role;
