-- 151: one vote per person on event polls (Agent 08).
-- Additive and safe to run twice.
--
-- Before: the vote route added 1 to a counter in event_polls.votes, any member
-- could overwrite the counts directly, and two votes at once could lose one.
-- Now each person's vote is one row; changing it replaces the row; the counts
-- are worked out in the database while the poll row is locked.
--
-- Counts recorded before this migration are kept in legacy_votes and added to
-- the new counts, so no earlier vote is lost.

CREATE TABLE IF NOT EXISTS public.event_poll_votes (
  poll_id uuid NOT NULL REFERENCES public.event_polls(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  option_index integer NOT NULL CHECK (option_index >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_event_poll_votes_user ON public.event_poll_votes(user_id);

ALTER TABLE public.event_poll_votes ENABLE ROW LEVEL SECURITY;

-- People see only their own vote. Writes go through event_poll_vote().
DROP POLICY IF EXISTS event_poll_votes_select_own ON public.event_poll_votes;
CREATE POLICY event_poll_votes_select_own ON public.event_poll_votes FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
REVOKE INSERT, UPDATE, DELETE ON public.event_poll_votes FROM anon, authenticated;
GRANT SELECT ON public.event_poll_votes TO authenticated;

-- Keep the counts from before. New polls start with no earlier counts; the
-- default is set before the copy so a second run never copies new counts.
ALTER TABLE public.event_polls ADD COLUMN IF NOT EXISTS legacy_votes jsonb;
ALTER TABLE public.event_polls ALTER COLUMN legacy_votes SET DEFAULT '{}'::jsonb;
UPDATE public.event_polls SET legacy_votes = coalesce(votes, '{}'::jsonb) WHERE legacy_votes IS NULL;

-- Members could rewrite the counts; now only the people who run the event can
-- edit a poll. (Delete and create were already officers only.)
DROP POLICY IF EXISTS event_polls_update ON public.event_polls;
CREATE POLICY event_polls_update ON public.event_polls FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_polls.event_id AND public.is_org_officer(e.org_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_polls.event_id AND public.is_org_officer(e.org_id)));

-- Officers editing a poll cannot write the counts; only the vote function can.
CREATE OR REPLACE FUNCTION public.trg_event_polls_protect_counts()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  -- Inside event_poll_vote() (SECURITY DEFINER) current_user is the owner,
  -- not the signed-in person's role.
  IF current_user IN ('authenticated', 'anon')
     AND (NEW.votes IS DISTINCT FROM OLD.votes OR NEW.legacy_votes IS DISTINCT FROM OLD.legacy_votes) THEN
    RAISE EXCEPTION 'Poll results can only change when someone votes.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_event_polls_protect_counts() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_polls_protect_counts ON public.event_polls;
CREATE TRIGGER event_polls_protect_counts BEFORE UPDATE ON public.event_polls
  FOR EACH ROW EXECUTE FUNCTION public.trg_event_polls_protect_counts();

-- Cast or change a vote. Returns the poll with fresh counts and the caller's vote.
CREATE OR REPLACE FUNCTION public.event_poll_vote(p_poll_id uuid, p_option integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_poll public.event_polls;
  v_org uuid;
  v_status text;
  v_options integer;
  v_counts jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Your session has ended. Sign in again.' USING ERRCODE = '42501';
  END IF;

  -- Lock the poll so two votes at the same moment are counted one after the other.
  SELECT * INTO v_poll FROM public.event_polls WHERE id = p_poll_id FOR UPDATE;
  IF v_poll.id IS NULL THEN
    RAISE EXCEPTION 'We couldn''t find that poll.' USING ERRCODE = 'P0002';
  END IF;
  SELECT org_id, status INTO v_org, v_status FROM public.events WHERE id = v_poll.event_id;
  IF v_org IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = v_org AND om.user_id = v_uid
      AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
  ) THEN
    -- Same answer as a missing poll, so nobody learns about other chapters' polls.
    RAISE EXCEPTION 'We couldn''t find that poll.' USING ERRCODE = 'P0002';
  END IF;
  IF v_status = 'draft' AND NOT public.is_org_officer(v_org) THEN
    RAISE EXCEPTION 'We couldn''t find that poll.' USING ERRCODE = 'P0002';
  END IF;

  v_options := CASE WHEN jsonb_typeof(v_poll.options) = 'array' THEN jsonb_array_length(v_poll.options) ELSE 0 END;
  IF p_option IS NULL OR p_option < 0 OR p_option >= v_options THEN
    RAISE EXCEPTION 'Choose one of the poll''s options.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.event_poll_votes (poll_id, user_id, option_index)
  VALUES (v_poll.id, v_uid, p_option)
  ON CONFLICT (poll_id, user_id)
  DO UPDATE SET option_index = EXCLUDED.option_index, updated_at = now();

  -- Earlier counts plus one per person now.
  SELECT coalesce(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_counts
  FROM (
    SELECT k, sum(n)::int AS n FROM (
      SELECT key AS k, CASE WHEN jsonb_typeof(value) = 'number' THEN value::text::int ELSE 0 END AS n
      FROM jsonb_each(coalesce(v_poll.legacy_votes, '{}'::jsonb))
      UNION ALL
      SELECT option_index::text, count(*)::int FROM public.event_poll_votes
      WHERE poll_id = v_poll.id GROUP BY option_index
    ) parts GROUP BY k
  ) totals;

  UPDATE public.event_polls SET votes = v_counts WHERE id = v_poll.id;

  RETURN jsonb_build_object(
    'id', v_poll.id,
    'event_id', v_poll.event_id,
    'question', v_poll.question,
    'options', v_poll.options,
    'votes', v_counts,
    'my_vote', p_option
  );
END;
$$;

REVOKE ALL ON FUNCTION public.event_poll_vote(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_poll_vote(uuid, integer) TO authenticated, service_role;
