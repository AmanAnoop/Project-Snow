-- 336: signatures on a form can end on a date, and people are asked once to sign again.
--
--   forms.signatures_valid_until   the last day signatures count; empty: they never end
--   signature_renewals             one row for each person to ask, until they are told
--
-- A waiver signed through the form ends with it. Officers set a paper copy's
-- end date on the waiver. After the last day, in the chapter's own time zone,
-- expire_signatures() marks the waiver expired and stops counting the answer,
-- which is kept. Every list that shows signed forms and waivers follows. An
-- expired waiver counts again only after signing the form, or with a new paper
-- copy. Additive, safe to run twice.
ALTER TABLE public.forms ADD COLUMN IF NOT EXISTS signatures_valid_until date;
COMMENT ON COLUMN public.forms.signatures_valid_until IS 'The last day signatures on this form count. Someone who signs after it has no end date until an officer sets the next one.';

CREATE TABLE IF NOT EXISTS public.signature_renewals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  form_id uuid REFERENCES public.forms(id) ON DELETE CASCADE,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  asked_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_signature_renewals_to_ask ON public.signature_renewals(org_id) WHERE asked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_signature_renewals_member ON public.signature_renewals(member_id);
CREATE INDEX IF NOT EXISTS idx_signature_renewals_form ON public.signature_renewals(form_id);
ALTER TABLE public.signature_renewals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.signature_renewals FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.signature_renewals TO service_role;
COMMENT ON TABLE public.signature_renewals IS 'Server only: the waiver job writes and reads it.';

-- When a waiver signed with this answer ends, for the rule in 329. Days are the
-- chapter's own: 9 pm in Chicago on the last day is still the last day.
CREATE OR REPLACE FUNCTION public.waiver_end_for_answer(p_response_id uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN f.signatures_valid_until >= (r.submitted_at AT TIME ZONE coalesce(o.timezone, 'America/Chicago'))::date
    THEN f.signatures_valid_until::timestamp AT TIME ZONE 'UTC' END
  FROM public.form_responses r JOIN public.forms f ON f.id = r.form_id JOIN public.organizations o ON o.id = f.org_id WHERE r.id = p_response_id;
$$;
REVOKE ALL ON FUNCTION public.waiver_end_for_answer(uuid) FROM PUBLIC, anon, authenticated;

-- A new end date on the form moves the waivers people signed on it.
CREATE OR REPLACE FUNCTION public.forms_move_waiver_end_dates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.sports_waivers w SET expires_at = NEW.signatures_valid_until::timestamp AT TIME ZONE 'UTC'
  WHERE w.org_id = NEW.org_id AND w.waiver_type = NEW.type AND w.status = 'completed'
    AND w.document_url = '/forms/' || NEW.id || '/fill'
    -- One that already ended needs a new signature, not a later date.
    AND (w.expires_at IS NULL OR (w.expires_at AT TIME ZONE 'UTC')::date >= public.org_today(NEW.org_id));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.forms_move_waiver_end_dates() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS forms_move_waiver_end_dates ON public.forms;
CREATE TRIGGER forms_move_waiver_end_dates AFTER UPDATE OF signatures_valid_until ON public.forms
  FOR EACH ROW WHEN (NEW.signatures_valid_until IS DISTINCT FROM OLD.signatures_valid_until)
  EXECUTE FUNCTION public.forms_move_waiver_end_dates();

-- Ends what ran out before p_today, the chapter's date, and lists who to ask.
-- Each signature ends once, so each is asked about once. Returns how many.
CREATE OR REPLACE FUNCTION public.expire_signatures(p_org_id uuid, p_today date)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_zone text := coalesce((SELECT o.timezone FROM public.organizations o WHERE o.id = p_org_id), 'America/Chicago');
  v_count integer;
BEGIN
  WITH ended AS (
    UPDATE public.form_responses r SET superseded_at = now()
    FROM public.forms f
    WHERE f.id = r.form_id AND f.org_id = p_org_id AND f.signatures_valid_until < p_today
      AND r.superseded_at IS NULL AND r.member_id IS NOT NULL
      AND (r.submitted_at IS NULL OR (r.submitted_at AT TIME ZONE v_zone)::date <= f.signatures_valid_until)
    RETURNING r.member_id, f.id AS form_id, f.title),
  waivers AS (
    UPDATE public.sports_waivers w SET status = 'expired'
    WHERE w.org_id = p_org_id AND w.status = 'completed' AND (w.expires_at AT TIME ZONE 'UTC')::date < p_today
    RETURNING w.member_id, w.waiver_type),
  counted AS (
    UPDATE public.member_profiles m SET forms_completed = greatest(coalesce(m.forms_completed, 0) - e.n, 0)
    FROM (SELECT member_id, count(DISTINCT form_id)::int AS n FROM ended GROUP BY member_id) e WHERE m.id = e.member_id
    RETURNING m.id),
  asked AS (
    SELECT DISTINCT e.member_id, e.form_id, e.title FROM ended e
    UNION
    -- A paper copy, or a waiver whose form isn't there any more. Not twice for one signed on the form.
    SELECT w.member_id, f.id, coalesce(f.title, initcap(replace(w.waiver_type, '_', ' ')))
    FROM waivers w LEFT JOIN LATERAL (
      SELECT x.id, x.title FROM public.forms x WHERE x.org_id = p_org_id AND x.type = w.waiver_type ORDER BY x.created_at DESC LIMIT 1) f ON true
    WHERE NOT EXISTS (SELECT 1 FROM ended e JOIN public.forms y ON y.id = e.form_id WHERE e.member_id = w.member_id AND y.type = w.waiver_type))
  INSERT INTO public.signature_renewals (org_id, member_id, form_id, title) SELECT p_org_id, a.member_id, a.form_id, a.title FROM asked a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.expire_signatures(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_signatures(uuid, date) TO service_role;
