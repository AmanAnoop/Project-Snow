-- 306: a club election candidate belongs to the election's club.
--
-- The election and, when one is picked, the member have to be in the same club
-- as the candidate. Checked when a candidate is added and when any of the three
-- changes, whoever does it. Candidates already saved are left as they are.
-- Safe to run twice.
CREATE OR REPLACE FUNCTION public.club_election_candidates_same_club()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.club_elections e WHERE e.id = NEW.election_id AND e.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'That election isn''t in this club.' USING ERRCODE = '23514';
  END IF;
  IF NEW.member_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = NEW.member_id AND m.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'That member isn''t in this club.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.club_election_candidates_same_club() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS club_election_candidates_same_club_insert ON public.club_election_candidates;
CREATE TRIGGER club_election_candidates_same_club_insert BEFORE INSERT ON public.club_election_candidates
  FOR EACH ROW EXECUTE FUNCTION public.club_election_candidates_same_club();
-- Not when a member leaves the roster, which only empties member_id.
DROP TRIGGER IF EXISTS club_election_candidates_same_club_update ON public.club_election_candidates;
CREATE TRIGGER club_election_candidates_same_club_update BEFORE UPDATE ON public.club_election_candidates
  FOR EACH ROW WHEN (NEW.election_id IS DISTINCT FROM OLD.election_id OR NEW.org_id IS DISTINCT FROM OLD.org_id
    OR (NEW.member_id IS NOT NULL AND NEW.member_id IS DISTINCT FROM OLD.member_id))
  EXECUTE FUNCTION public.club_election_candidates_same_club();
