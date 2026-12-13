-- 086: recruitment — one pipeline stage per PNM, bid votes, event attendance
-- moving PNMs along, and tighter privacy on PNM data. Additive and re-runnable.
--
--   * pnm_leads.stage: lead → met → invited → bid_voted → bid_extended →
--     accepted / declined / dropped. Backfilled from the old `status` enum,
--     and kept in step with it by a trigger (old readers still use `status`).
--   * pnm_bid_votes / pnm_bid_ballots: one ballot per member per vote
--     (unique). A member sees only their own ballot. Counts come from
--     pnm_bid_vote_counts(), for the owner, president and recruitment chair.
--   * Event invites: inviting a PNM to an event moves a lead to "invited";
--     checking them in at the door moves a lead to "met". Both are logged
--     in activity_events.
--   * Evaluations, relationships, rush matches, enrichment logs and event
--     invites are no longer readable by general members.

-- ── 1. Pipeline stage ────────────────────────────────────────
ALTER TABLE public.pnm_leads ADD COLUMN IF NOT EXISTS stage text;
ALTER TABLE public.pnm_leads ADD COLUMN IF NOT EXISTS stage_changed_at timestamptz;

CREATE OR REPLACE FUNCTION public.pnm_stage_from_status(p_status text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE p_status
    WHEN 'lead' THEN 'lead'
    WHEN 'contacted' THEN 'met'
    WHEN 'attended' THEN 'met'
    WHEN 'interested' THEN 'met'
    WHEN 'invited' THEN 'invited'
    WHEN 'high_priority' THEN 'invited'
    WHEN 'bid_discussion' THEN 'invited'
    WHEN 'bid_extended' THEN 'bid_extended'
    WHEN 'accepted' THEN 'accepted'
    WHEN 'declined' THEN 'declined'
    WHEN 'removed' THEN 'dropped'
    ELSE 'lead'
  END;
$$;

CREATE OR REPLACE FUNCTION public.pnm_status_from_stage(p_stage text)
RETURNS public.pnm_status LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT (CASE p_stage
    WHEN 'lead' THEN 'lead'
    WHEN 'met' THEN 'attended'
    WHEN 'invited' THEN 'invited'
    WHEN 'bid_voted' THEN 'bid_discussion'
    WHEN 'bid_extended' THEN 'bid_extended'
    WHEN 'accepted' THEN 'accepted'
    WHEN 'declined' THEN 'declined'
    WHEN 'dropped' THEN 'removed'
    ELSE 'lead'
  END)::public.pnm_status;
$$;

-- Backfill first (the sync trigger is dropped so it cannot interfere).
DROP TRIGGER IF EXISTS trg_pnm_leads_stage_sync ON public.pnm_leads;

UPDATE public.pnm_leads
SET stage = public.pnm_stage_from_status(status::text),
    stage_changed_at = COALESCE(stage_changed_at, updated_at, created_at, now())
WHERE stage IS NULL;

UPDATE public.pnm_leads
SET stage_changed_at = COALESCE(updated_at, created_at, now())
WHERE stage_changed_at IS NULL;

ALTER TABLE public.pnm_leads ALTER COLUMN stage SET DEFAULT 'lead';
ALTER TABLE public.pnm_leads ALTER COLUMN stage SET NOT NULL;
ALTER TABLE public.pnm_leads ALTER COLUMN stage_changed_at SET DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pnm_leads_stage_check' AND conrelid = 'public.pnm_leads'::regclass
  ) THEN
    ALTER TABLE public.pnm_leads ADD CONSTRAINT pnm_leads_stage_check
      CHECK (stage IN ('lead','met','invited','bid_voted','bid_extended','accepted','declined','dropped'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pnm_leads_org_stage ON public.pnm_leads(org_id, stage);

-- Whichever of stage / status a writer changes, the other follows.
CREATE OR REPLACE FUNCTION public.pnm_leads_sync_stage()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- A writer that only sets the old status (stage left at its default)
    -- gets the matching stage; a writer that sets the stage gets the status.
    IF NEW.stage IS NULL OR (NEW.stage = 'lead' AND NEW.status IS NOT NULL AND NEW.status::text <> 'lead') THEN
      NEW.stage := public.pnm_stage_from_status(COALESCE(NEW.status::text, 'lead'));
    ELSE
      NEW.status := public.pnm_status_from_stage(NEW.stage);
    END IF;
    NEW.stage_changed_at := COALESCE(NEW.stage_changed_at, now());
  ELSIF NEW.stage IS DISTINCT FROM OLD.stage THEN
    NEW.status := public.pnm_status_from_stage(NEW.stage);
    NEW.stage_changed_at := now();
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.stage := public.pnm_stage_from_status(NEW.status::text);
    IF NEW.stage IS DISTINCT FROM OLD.stage THEN
      NEW.stage_changed_at := now();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pnm_leads_sync_stage() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_pnm_leads_stage_sync
  BEFORE INSERT OR UPDATE OF stage, status ON public.pnm_leads
  FOR EACH ROW EXECUTE FUNCTION public.pnm_leads_sync_stage();

-- ── 2. Bid votes ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pnm_bid_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  pnm_id uuid NOT NULL REFERENCES public.pnm_leads(id) ON DELETE CASCADE,
  -- The PNM's name at the time the vote opened, so members who cannot read
  -- pnm_leads still know who they are voting on. Set by trigger.
  pnm_name text NOT NULL DEFAULT '',
  eligibility text NOT NULL DEFAULT 'members' CHECK (eligibility IN ('members', 'officers')),
  threshold_numerator int NOT NULL DEFAULT 2,
  threshold_denominator int NOT NULL DEFAULT 3,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  outcome text CHECK (outcome IN ('passed', 'failed')),
  yes_count int,
  no_count int,
  abstain_count int,
  eligible_count int,
  opened_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  closed_at timestamptz,
  CHECK (threshold_numerator > 0 AND threshold_denominator > 0 AND threshold_numerator <= threshold_denominator),
  CHECK (char_length(pnm_name) <= 200),
  CHECK (outcome IS NULL OR status = 'closed')
);

CREATE INDEX IF NOT EXISTS idx_pnm_bid_votes_org ON public.pnm_bid_votes(org_id, opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_pnm_bid_votes_pnm ON public.pnm_bid_votes(pnm_id);
CREATE INDEX IF NOT EXISTS idx_pnm_bid_votes_opened_by ON public.pnm_bid_votes(opened_by);
CREATE INDEX IF NOT EXISTS idx_pnm_bid_votes_closed_by ON public.pnm_bid_votes(closed_by);
-- One open vote per PNM.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pnm_bid_votes_open ON public.pnm_bid_votes(pnm_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.pnm_bid_ballots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  vote_id uuid NOT NULL REFERENCES public.pnm_bid_votes(id) ON DELETE CASCADE,
  voter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  choice text NOT NULL CHECK (choice IN ('yes', 'no', 'abstain')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vote_id, voter_id)
);

CREATE INDEX IF NOT EXISTS idx_pnm_bid_ballots_org ON public.pnm_bid_ballots(org_id);
CREATE INDEX IF NOT EXISTS idx_pnm_bid_ballots_vote ON public.pnm_bid_ballots(vote_id);
CREATE INDEX IF NOT EXISTS idx_pnm_bid_ballots_voter ON public.pnm_bid_ballots(voter_id);

-- Who may vote: an active member (not alumni, parents, advisors or campus
-- staff), or for an officers-only vote an active officer.
CREATE OR REPLACE FUNCTION public.pnm_bid_role_eligible(p_role text, p_status text, p_eligibility text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_status = 'active' AND CASE
    WHEN p_eligibility = 'officers' THEN p_role = ANY (ARRAY[
      'owner','president','vice_president','treasurer','secretary','social_chair',
      'recruitment_chair','risk_manager','philanthropy_chair','alumni_chair','nme_chair',
      'standards_chair','pr_chair','captain','co_captain','travel_coordinator',
      'equipment_manager','safety_officer'])
    ELSE NOT (p_role = ANY (ARRAY['alumni','parent','advisor','university_admin','campus_rec_admin']))
  END;
$$;
REVOKE ALL ON FUNCTION public.pnm_bid_role_eligible(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pnm_bid_role_eligible(text, text, text) TO authenticated, service_role;

-- Whether the signed-in user may vote in a vote of this org and eligibility.
CREATE OR REPLACE FUNCTION public.pnm_bid_can_vote(p_org_id uuid, p_eligibility text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_members m
    WHERE m.org_id = p_org_id
      AND m.user_id = (SELECT auth.uid())
      AND public.pnm_bid_role_eligible(m.role::text, m.status::text, p_eligibility)
  );
$$;
REVOKE ALL ON FUNCTION public.pnm_bid_can_vote(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pnm_bid_can_vote(uuid, text) TO authenticated, service_role;

-- Fill the PNM's name on open; closed votes are final.
CREATE OR REPLACE FUNCTION public.pnm_bid_votes_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_name text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT p.full_name INTO v_name FROM public.pnm_leads p
    WHERE p.id = NEW.pnm_id AND p.org_id = NEW.org_id;
    IF v_name IS NULL THEN
      RAISE EXCEPTION 'PNM not found' USING ERRCODE = 'P0002';
    END IF;
    NEW.pnm_name := left(v_name, 200);
    NEW.status := 'open';
    NEW.outcome := NULL;
    NEW.yes_count := NULL;
    NEW.no_count := NULL;
    NEW.abstain_count := NULL;
    NEW.eligible_count := NULL;
    NEW.closed_by := NULL;
    NEW.closed_at := NULL;
    NEW.opened_at := now();
    RETURN NEW;
  END IF;
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'This vote is already closed' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.pnm_id IS DISTINCT FROM OLD.pnm_id
     OR NEW.pnm_name IS DISTINCT FROM OLD.pnm_name OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
     OR NEW.opened_at IS DISTINCT FROM OLD.opened_at THEN
    RAISE EXCEPTION 'These details of a vote cannot change' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status <> 'open' THEN
    NEW.closed_at := COALESCE(NEW.closed_at, now());
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pnm_bid_votes_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pnm_bid_votes_guard ON public.pnm_bid_votes;
CREATE TRIGGER trg_pnm_bid_votes_guard
  BEFORE INSERT OR UPDATE ON public.pnm_bid_votes
  FOR EACH ROW EXECUTE FUNCTION public.pnm_bid_votes_guard();

-- Counts for one vote (never who voted what), for the recruitment leads.
CREATE OR REPLACE FUNCTION public.pnm_bid_vote_counts(p_vote_id uuid)
RETURNS TABLE (yes_votes int, no_votes int, abstain_votes int, eligible_voters int)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_org uuid;
  v_eligibility text;
BEGIN
  SELECT bv.org_id, bv.eligibility INTO v_org, v_eligibility
  FROM public.pnm_bid_votes bv WHERE bv.id = p_vote_id;
  IF v_org IS NULL OR NOT public.org_role_in(v_org, ARRAY['owner','president','recruitment_chair']) THEN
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

ALTER TABLE public.pnm_bid_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pnm_bid_ballots ENABLE ROW LEVEL SECURITY;

-- Recruitment leads see every vote with its results; other members see only
-- open votes they can vote in (results are blank until closed).
DROP POLICY IF EXISTS pnm_bid_votes_select ON public.pnm_bid_votes;
CREATE POLICY pnm_bid_votes_select ON public.pnm_bid_votes FOR SELECT TO authenticated
  USING (
    public.org_role_in(org_id, ARRAY['owner','president','recruitment_chair'])
    OR (status = 'open' AND public.pnm_bid_can_vote(org_id, eligibility))
  );
DROP POLICY IF EXISTS pnm_bid_votes_insert ON public.pnm_bid_votes;
CREATE POLICY pnm_bid_votes_insert ON public.pnm_bid_votes FOR INSERT TO authenticated
  WITH CHECK (
    public.org_role_in(org_id, ARRAY['owner','president','recruitment_chair'])
    AND opened_by = (SELECT auth.uid())
  );
DROP POLICY IF EXISTS pnm_bid_votes_update ON public.pnm_bid_votes;
CREATE POLICY pnm_bid_votes_update ON public.pnm_bid_votes FOR UPDATE TO authenticated
  USING (public.org_role_in(org_id, ARRAY['owner','president','recruitment_chair']))
  WITH CHECK (public.org_role_in(org_id, ARRAY['owner','president','recruitment_chair']));

-- A ballot is readable only by the person who cast it. Cast once, while the
-- vote is open, by an eligible member, as themselves. No edits, no deletes.
DROP POLICY IF EXISTS pnm_bid_ballots_select ON public.pnm_bid_ballots;
CREATE POLICY pnm_bid_ballots_select ON public.pnm_bid_ballots FOR SELECT TO authenticated
  USING (voter_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS pnm_bid_ballots_insert ON public.pnm_bid_ballots;
CREATE POLICY pnm_bid_ballots_insert ON public.pnm_bid_ballots FOR INSERT TO authenticated
  WITH CHECK (
    voter_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.pnm_bid_votes v
      WHERE v.id = pnm_bid_ballots.vote_id
        AND v.org_id = pnm_bid_ballots.org_id
        AND v.status = 'open'
        AND public.pnm_bid_can_vote(v.org_id, v.eligibility)
    )
  );

-- ── 3. Event invites move PNMs along ─────────────────────────
CREATE INDEX IF NOT EXISTS idx_event_pnm_invites_pnm ON public.event_pnm_invites(pnm_id);
CREATE INDEX IF NOT EXISTS idx_event_pnm_invites_org ON public.event_pnm_invites(org_id);
CREATE INDEX IF NOT EXISTS idx_event_pnm_invites_event ON public.event_pnm_invites(event_id);

CREATE OR REPLACE FUNCTION public.pnm_invite_advance_stage()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_from text;
  v_to text;
  v_summary text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.checked_in, false) THEN
      v_to := 'met';
    ELSE
      v_to := 'invited';
    END IF;
  ELSIF COALESCE(NEW.checked_in, false) AND NOT COALESCE(OLD.checked_in, false) THEN
    v_to := 'met';
  ELSE
    RETURN NEW;
  END IF;

  SELECT p.stage INTO v_from FROM public.pnm_leads p
  WHERE p.id = NEW.pnm_id AND p.org_id = NEW.org_id
  FOR UPDATE;
  IF v_from IS NULL THEN
    RETURN NEW;
  END IF;
  -- Only ever forward: an invite moves a lead or met PNM to invited; a
  -- check-in moves a lead to met.
  IF v_to = 'invited' AND v_from NOT IN ('lead', 'met') THEN
    RETURN NEW;
  END IF;
  IF v_to = 'met' AND v_from <> 'lead' THEN
    RETURN NEW;
  END IF;

  UPDATE public.pnm_leads SET stage = v_to WHERE id = NEW.pnm_id;

  v_summary := CASE v_to WHEN 'met' THEN 'moved to Met (checked in at an event)'
                         ELSE 'moved to Invited (invited to an event)' END;
  INSERT INTO public.activity_events (org_id, actor_id, entity_type, entity_id, action, summary, metadata)
  VALUES (NEW.org_id, (SELECT auth.uid()), 'pnm', NEW.pnm_id, 'stage_changed', v_summary,
          jsonb_build_object('from', v_from, 'to', v_to, 'event_id', NEW.event_id));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pnm_invite_advance_stage() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_event_pnm_invites_stage ON public.event_pnm_invites;
CREATE TRIGGER trg_event_pnm_invites_stage
  AFTER INSERT OR UPDATE OF checked_in ON public.event_pnm_invites
  FOR EACH ROW EXECUTE FUNCTION public.pnm_invite_advance_stage();

-- ── 4. Privacy ───────────────────────────────────────────────
-- pnm_leads (with phone and email) and pnm_texts stay officer-only (001).

-- Evaluations: scores and notes for the recruitment leads, plus the
-- evaluator's own (named) evaluations. Officers may submit.
DROP POLICY IF EXISTS pnm_evaluations_org_select ON public.pnm_evaluations;
CREATE POLICY pnm_evaluations_org_select ON public.pnm_evaluations FOR SELECT
  USING (
    evaluator_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.pnm_leads pl
      WHERE pl.id = pnm_evaluations.pnm_id
        AND public.org_role_in(pl.org_id, ARRAY['owner','president','recruitment_chair'])
    )
  );

DROP POLICY IF EXISTS pnm_evaluations_org_insert ON public.pnm_evaluations;
CREATE POLICY pnm_evaluations_org_insert ON public.pnm_evaluations FOR INSERT
  WITH CHECK (
    (evaluator_id IS NULL OR evaluator_id = (SELECT auth.uid()))
    AND EXISTS (
      SELECT 1 FROM public.pnm_leads pl
      WHERE pl.id = pnm_evaluations.pnm_id
        AND public.is_org_officer(pl.org_id)
    )
  );

DROP POLICY IF EXISTS pnm_evaluations_org_update ON public.pnm_evaluations;
CREATE POLICY pnm_evaluations_org_update ON public.pnm_evaluations FOR UPDATE
  USING (
    evaluator_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.pnm_leads pl
      WHERE pl.id = pnm_evaluations.pnm_id
        AND public.org_role_in(pl.org_id, ARRAY['owner','president','recruitment_chair'])
    )
  );

CREATE INDEX IF NOT EXISTS idx_pnm_evaluations_evaluator ON public.pnm_evaluations(evaluator_id);

-- Relationships (with notes), rush matches and enrichment logs: officers.
DROP POLICY IF EXISTS "pnm_relationships_org_select" ON public.pnm_relationships;
-- 084 combined the read rules into one; remove it too, or members could still read.
DROP POLICY IF EXISTS pnm_relationships_select_merged ON public.pnm_relationships;
CREATE POLICY "pnm_relationships_org_select" ON public.pnm_relationships
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.pnm_leads p
      WHERE p.id = pnm_relationships.pnm_id
        AND public.is_org_officer(p.org_id)
    )
  );
CREATE INDEX IF NOT EXISTS idx_pnm_relationships_member ON public.pnm_relationships(member_id);

DROP POLICY IF EXISTS "pnm_rush_matches_org_select" ON public.pnm_rush_matches;
DROP POLICY IF EXISTS pnm_rush_matches_select_merged ON public.pnm_rush_matches;
CREATE POLICY "pnm_rush_matches_org_select" ON public.pnm_rush_matches
  FOR SELECT TO authenticated
  USING (public.is_org_officer(org_id));
CREATE INDEX IF NOT EXISTS idx_pnm_rush_matches_member ON public.pnm_rush_matches(member_id);

DROP POLICY IF EXISTS "pnm_enrichment_logs_org" ON public.pnm_enrichment_logs;
CREATE POLICY "pnm_enrichment_logs_org" ON public.pnm_enrichment_logs
  FOR SELECT TO authenticated
  USING (public.is_org_officer(org_id));
CREATE INDEX IF NOT EXISTS idx_pnm_enrichment_logs_org ON public.pnm_enrichment_logs(org_id);
CREATE INDEX IF NOT EXISTS idx_pnm_enrichment_logs_pnm ON public.pnm_enrichment_logs(pnm_id);
CREATE INDEX IF NOT EXISTS idx_pnm_enrichment_logs_actor ON public.pnm_enrichment_logs(actor_id);

-- Event invites carry RSVP tokens: officers only (was: any member could read
-- and delete them). The public RSVP page uses the service role.
DROP POLICY IF EXISTS event_pnm_invites_org ON public.event_pnm_invites;
CREATE POLICY event_pnm_invites_org ON public.event_pnm_invites FOR ALL
  USING (public.is_org_officer(org_id))
  WITH CHECK (public.is_org_officer(org_id));

COMMENT ON COLUMN public.pnm_leads.stage IS
  'Recruitment pipeline stage (lead, met, invited, bid_voted, bid_extended, accepted, declined, dropped). Kept in step with status by trigger.';
COMMENT ON TABLE public.pnm_bid_ballots IS
  'One ballot per member per bid vote. Readable only by the voter; counts via pnm_bid_vote_counts().';
