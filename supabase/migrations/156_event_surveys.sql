-- 156: a short survey after an event (Agent 08). Additive and safe to run twice.
--
-- People who came (checked in, or said they were going) can rate the event
-- from 1 to 5 and leave a comment once it has started. Each person has one
-- answer and can change it. People see only their own answer; officers see the
-- results without names (average, count, and the comments), through
-- event_survey_summary().

CREATE TABLE IF NOT EXISTS public.event_survey_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (comment IS NULL OR char_length(comment) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_event_survey_responses_org ON public.event_survey_responses(org_id);
CREATE INDEX IF NOT EXISTS idx_event_survey_responses_user ON public.event_survey_responses(user_id);

ALTER TABLE public.event_survey_responses ENABLE ROW LEVEL SECURITY;

-- Who may answer: a member of the event's chapter who came or said they were
-- going, once the event has started.
CREATE OR REPLACE FUNCTION public.can_answer_event_survey(p_event_id uuid, p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.events e
    JOIN public.member_profiles mp ON mp.org_id = e.org_id AND mp.user_id = (SELECT auth.uid())
    JOIN public.event_rsvps r ON r.event_id = e.id AND r.member_id = mp.id
    WHERE e.id = p_event_id
      AND e.org_id = p_org_id
      AND e.starts_at <= now()
      AND e.status NOT IN ('draft', 'cancelled')
      AND (r.checked_in OR r.status = 'going')
      AND public.is_org_member(e.org_id)
  );
$$;
REVOKE ALL ON FUNCTION public.can_answer_event_survey(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_answer_event_survey(uuid, uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS event_survey_responses_select_own ON public.event_survey_responses;
CREATE POLICY event_survey_responses_select_own ON public.event_survey_responses FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS event_survey_responses_insert_own ON public.event_survey_responses;
CREATE POLICY event_survey_responses_insert_own ON public.event_survey_responses FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.can_answer_event_survey(event_id, org_id));
DROP POLICY IF EXISTS event_survey_responses_update_own ON public.event_survey_responses;
CREATE POLICY event_survey_responses_update_own ON public.event_survey_responses FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()) AND public.can_answer_event_survey(event_id, org_id));

GRANT SELECT, INSERT, UPDATE ON public.event_survey_responses TO authenticated;
REVOKE DELETE ON public.event_survey_responses FROM anon, authenticated;

-- Results for officers, without names.
CREATE OR REPLACE FUNCTION public.event_survey_summary(p_event_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.events WHERE id = p_event_id;
  IF v_org IS NULL OR NOT public.is_org_officer(v_org) THEN
    RAISE EXCEPTION 'We couldn''t find that survey.' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'responses', count(*),
      'average', round(avg(rating)::numeric, 1),
      'by_rating', coalesce((
        SELECT jsonb_object_agg(rating::text, n) FROM (
          SELECT rating, count(*) AS n FROM public.event_survey_responses
          WHERE event_id = p_event_id GROUP BY rating
        ) g), '{}'::jsonb),
      'comments', coalesce((
        SELECT jsonb_agg(comment ORDER BY updated_at DESC) FROM public.event_survey_responses
        WHERE event_id = p_event_id AND nullif(trim(comment), '') IS NOT NULL
      ), '[]'::jsonb)
    )
    FROM public.event_survey_responses WHERE event_id = p_event_id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.event_survey_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_survey_summary(uuid) TO authenticated, service_role;
