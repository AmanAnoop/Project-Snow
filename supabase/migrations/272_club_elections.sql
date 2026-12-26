-- 272: club elections go through these functions.
--
--   cast_club_vote(election, candidate)  your vote, one per election; you can
--                                        change it until the election closes
--   my_club_votes(org)                   your own choices
--   club_election_results(org)           counts, for closed elections only
--   club_election_states(org)            draft, upcoming, open or closed now
--
-- Ballots are not read or written directly by anyone signed in. The table
-- already allows one ballot per person per election (migration 024).
-- Safe to run twice.

-- When an election is open. Reopening one sets a new opens_at, so an earlier
-- closing time no longer counts.
CREATE OR REPLACE FUNCTION public.club_election_state(p_status text, p_opens_at timestamptz, p_closes_at timestamptz)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN p_status = 'closed' THEN 'closed'
    WHEN p_status IS DISTINCT FROM 'open' THEN 'draft'
    WHEN p_opens_at > clock_timestamp() THEN 'upcoming'
    WHEN p_closes_at <= clock_timestamp() AND (p_opens_at IS NULL OR p_closes_at > p_opens_at) THEN 'closed'
    ELSE 'open'
  END;
$$;
REVOKE ALL ON FUNCTION public.club_election_state(text, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_election_state(text, timestamptz, timestamptz) TO authenticated, service_role;

-- The same answer for the page, so it never offers a vote that would be
-- refused. Runs as the caller: people see the elections they can read.
CREATE OR REPLACE FUNCTION public.club_election_states(p_org_id uuid)
RETURNS TABLE (election_id uuid, state text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT e.id, public.club_election_state(e.status, e.opens_at, e.closes_at)
  FROM public.club_elections e WHERE e.org_id = p_org_id;
$$;
REVOKE ALL ON FUNCTION public.club_election_states(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.club_election_states(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cast_club_vote(p_election_id uuid, p_candidate_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_election public.club_elections;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to vote.' USING ERRCODE = '42501';
  END IF;
  -- Closing the election waits for votes being saved, and a vote that waited
  -- for the close sees it.
  SELECT * INTO v_election FROM public.club_elections WHERE id = p_election_id FOR SHARE;
  -- Same answer for a missing election and someone who may not vote in it.
  IF v_election.id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = v_election.org_id AND om.user_id = v_uid
      AND public.is_seat_eligible_status(om.status::text)
      AND public.membership_has_live_support_access(om.id)
  ) THEN
    RAISE EXCEPTION 'We couldn''t find that election.' USING ERRCODE = 'P0002';
  END IF;
  IF public.club_election_state(v_election.status, v_election.opens_at, v_election.closes_at) <> 'open' THEN
    RAISE EXCEPTION 'This election isn''t open for voting.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.club_election_candidates c WHERE c.id = p_candidate_id AND c.election_id = p_election_id) THEN
    RAISE EXCEPTION 'Choose a candidate from this election.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.club_election_votes (election_id, org_id, voter_user_id, candidate_id)
  VALUES (p_election_id, v_election.org_id, v_uid, p_candidate_id)
  ON CONFLICT (election_id, voter_user_id) DO UPDATE SET candidate_id = excluded.candidate_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.my_club_votes(p_org_id uuid)
RETURNS TABLE (election_id uuid, candidate_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT v.election_id, v.candidate_id FROM public.club_election_votes v
  WHERE v.org_id = p_org_id AND v.voter_user_id = (SELECT auth.uid()) AND public.is_org_member(p_org_id);
$$;

CREATE OR REPLACE FUNCTION public.club_election_results(p_org_id uuid)
RETURNS TABLE (election_id uuid, candidate_id uuid, votes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT e.id, c.id, count(v.id)
  FROM public.club_elections e
  JOIN public.club_election_candidates c ON c.election_id = e.id
  LEFT JOIN public.club_election_votes v ON v.election_id = e.id AND v.candidate_id = c.id
  WHERE e.org_id = p_org_id AND public.is_org_member(p_org_id)
    AND public.club_election_state(e.status, e.opens_at, e.closes_at) = 'closed'
  GROUP BY e.id, c.id;
$$;
REVOKE ALL ON FUNCTION public.cast_club_vote(uuid, uuid), public.my_club_votes(uuid), public.club_election_results(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cast_club_vote(uuid, uuid), public.my_club_votes(uuid), public.club_election_results(uuid) TO authenticated;

-- ── Ballots ──────────────────────────────────────────────────
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'club_election_votes' AND permissive = 'PERMISSIVE'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.club_election_votes', pol.policyname);
  END LOOP;
END;
$$;
REVOKE ALL ON public.club_election_votes FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.club_election_votes IS
  'Secret ballots. Written by cast_club_vote(), counted by club_election_results() once the election closes.';
