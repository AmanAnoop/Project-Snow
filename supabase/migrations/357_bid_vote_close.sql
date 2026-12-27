-- 357: what happens at the edges of a bid vote. Safe to run twice.
--
--   * Closing while ballots arrive: the database counts as it closes. A ballot
--     either lands before the count and is in it, or is refused as closed.
--   * Someone who is no longer eligible when the vote closes (left, removed,
--     suspended, or out of office in an officers' vote) is not counted.
--   * Who may vote and what it takes to pass are set at opening and never change.
--   * A tie has half the votes cast: it passes only where half is enough.

-- One definition of the count, for the live view and the close. Internal.
CREATE OR REPLACE FUNCTION public.pnm_bid_tally(p_vote_id uuid, p_org_id uuid, p_eligibility text)
RETURNS TABLE (yes_votes int, no_votes int, abstain_votes int, eligible_voters int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH eligible AS (
    SELECT m.user_id FROM public.org_members m
    WHERE m.org_id = p_org_id AND public.pnm_bid_role_eligible(m.role::text, m.status::text, p_eligibility)
  )
  SELECT
    count(*) FILTER (WHERE b.choice = 'yes')::int,
    count(*) FILTER (WHERE b.choice = 'no')::int,
    count(*) FILTER (WHERE b.choice = 'abstain')::int,
    (SELECT count(*) FROM eligible)::int
  FROM public.pnm_bid_ballots b
  WHERE b.vote_id = p_vote_id AND b.voter_id IN (SELECT e.user_id FROM eligible e);
$$;
REVOKE ALL ON FUNCTION public.pnm_bid_tally(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- The function from 313, counting that way.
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
  RETURN QUERY SELECT * FROM public.pnm_bid_tally(p_vote_id, v_org, v_eligibility);
END;
$$;
REVOKE ALL ON FUNCTION public.pnm_bid_vote_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pnm_bid_vote_counts(uuid) TO authenticated, service_role;

-- A ballot holds the vote row while it is saved, so a close waits for it; one
-- that comes after a close has started waits and then sees it closed.
CREATE OR REPLACE FUNCTION public.pnm_bid_ballot_while_open()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_status text;
BEGIN
  SELECT v.status INTO v_status FROM public.pnm_bid_votes v WHERE v.id = NEW.vote_id FOR SHARE;
  IF v_status IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'This vote is closed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pnm_bid_ballot_while_open() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_pnm_bid_ballot_while_open ON public.pnm_bid_ballots;
CREATE TRIGGER trg_pnm_bid_ballot_while_open BEFORE INSERT ON public.pnm_bid_ballots
  FOR EACH ROW EXECUTE FUNCTION public.pnm_bid_ballot_while_open();

-- Closing records the database's own count and result, whatever was sent. The
-- row is locked by the update, so no ballot can join while this counts.
CREATE OR REPLACE FUNCTION public.pnm_bid_vote_count_at_close()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Whoever is asking: a new rule means a new vote.
  IF NEW.eligibility IS DISTINCT FROM OLD.eligibility
    OR NEW.threshold_numerator IS DISTINCT FROM OLD.threshold_numerator
    OR NEW.threshold_denominator IS DISTINCT FROM OLD.threshold_denominator THEN
    RAISE EXCEPTION 'Who can vote and what it takes to pass are set when a vote opens' USING ERRCODE = '42501';
  END IF;
  IF OLD.status = 'open' AND NEW.status = 'closed' THEN
    SELECT t.yes_votes, t.no_votes, t.abstain_votes, t.eligible_voters
      INTO NEW.yes_count, NEW.no_count, NEW.abstain_count, NEW.eligible_count
      FROM public.pnm_bid_tally(OLD.id, OLD.org_id, OLD.eligibility) t;
    NEW.outcome := CASE
      WHEN NEW.yes_count + NEW.no_count > 0
        AND NEW.yes_count * NEW.threshold_denominator >= NEW.threshold_numerator * (NEW.yes_count + NEW.no_count)
      THEN 'passed' ELSE 'failed' END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pnm_bid_vote_count_at_close() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_pnm_bid_votes_tally ON public.pnm_bid_votes;
CREATE TRIGGER trg_pnm_bid_votes_tally BEFORE UPDATE ON public.pnm_bid_votes
  FOR EACH ROW EXECUTE FUNCTION public.pnm_bid_vote_count_at_close();
