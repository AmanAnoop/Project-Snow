-- 329: a player is confirmed for a team trip only with a travel authorization
-- and an emergency contact.
--
-- The travel authorization is the sports waiver of that name, completed, with a
-- signing date, and valid through the day the team returns. A signature has to
-- stand behind it: the player's own on the team's travel authorization form, or
-- a paper copy an officer recorded (330). "Completed" by itself is not enough,
-- and a waiver that ended needs a new signature or a new paper copy.
-- The emergency contact needs a name and a phone number. The answer says which one is missing, not what is on file.
-- Everyone already confirmed stays confirmed. When a player's own waiver ends
-- is for someone else on the team to set. Additive, safe to run twice.

-- Which answer a waiver was signed with. When the waiver ends, is taken back or
-- is removed, that answer stops counting too, so nothing but a new signature or
-- a new paper copy brings it back.
ALTER TABLE public.sports_waivers ADD COLUMN IF NOT EXISTS form_response_id uuid REFERENCES public.form_responses(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_sports_waivers_form_response ON public.sports_waivers(form_response_id);
-- Waivers signed before this point at the player's last answer on that form.
UPDATE public.sports_waivers w SET form_response_id = (
    SELECT r.id FROM public.form_responses r WHERE r.member_id = w.member_id AND '/forms/' || r.form_id || '/fill' = w.document_url ORDER BY r.submitted_at DESC NULLS LAST, r.id LIMIT 1)
WHERE w.form_response_id IS NULL AND w.document_url LIKE '/forms/%/fill';

CREATE OR REPLACE FUNCTION public.org_today(p_org_id uuid)
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (now() AT TIME ZONE coalesce((SELECT o.timezone FROM public.organizations o WHERE o.id = p_org_id), 'America/Chicago'))::date;
$$;
REVOKE ALL ON FUNCTION public.org_today(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.has_signed_travel_authorization(p_org_id uuid, p_member_id uuid, p_through date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sports_waivers w
    WHERE w.org_id = p_org_id AND w.member_id = p_member_id AND w.waiver_type = 'travel_authorization'
      AND w.status = 'completed' AND w.signed_at IS NOT NULL
      AND (w.expires_at IS NULL OR (w.expires_at AT TIME ZONE 'UTC')::date >= greatest(p_through, public.org_today(p_org_id)))
      -- Read by name, because migrations 330 and 331 add these columns.
      AND (to_jsonb(w) ->> 'source' = 'paper' OR EXISTS (
        SELECT 1 FROM public.form_responses r JOIN public.forms f ON f.id = r.form_id
        WHERE r.id = w.form_response_id AND r.member_id = p_member_id AND f.org_id = p_org_id AND f.type = 'travel_authorization'
          AND btrim(coalesce(r.signature, '')) <> '' AND to_jsonb(r) ->> 'superseded_at' IS NULL)));
$$;
REVOKE ALL ON FUNCTION public.has_signed_travel_authorization(uuid, uuid, date) FROM PUBLIC, anon, authenticated;

-- When a waiver signed with this answer ends. Migration 336 gives forms an end date.
CREATE OR REPLACE FUNCTION public.waiver_end_for_answer(p_response_id uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT NULL::timestamptz $$;
REVOKE ALL ON FUNCTION public.waiver_end_for_answer(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sports_waivers_own_end_date()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r record;
  v_fresh boolean := false;
BEGIN
  -- The server, and changes the database makes itself.
  IF (SELECT auth.uid()) IS NULL OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;

  IF NOT public.is_own_member_profile(NEW.member_id, NEW.org_id) THEN
    -- An officer: a new paper copy stands by itself, and anything else keeps the player's answer.
    IF TG_OP = 'INSERT' OR (NEW.document_url LIKE '%/waivers/%' AND NEW.document_url IS DISTINCT FROM OLD.document_url) THEN
      NEW.form_response_id := NULL;
      RETURN NEW;
    END IF;
    NEW.form_response_id := OLD.form_response_id;
    IF NEW.expires_at IS DISTINCT FROM OLD.expires_at AND (OLD.expires_at AT TIME ZONE 'UTC')::date < public.org_today(OLD.org_id) THEN
      RAISE EXCEPTION 'This waiver has ended. It needs a new signature or a new paper copy.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- The player. Only an answer signed after the last record of this waiver is a new signature.
  IF NEW.status = 'completed' THEN
    SELECT a.id, a.form_id, a.submitted_at INTO r
    FROM public.form_responses a JOIN public.forms f ON f.id = a.form_id
    WHERE f.org_id = NEW.org_id AND f.type = NEW.waiver_type AND a.member_id = NEW.member_id
      AND btrim(coalesce(a.signature, '')) <> '' AND to_jsonb(a) ->> 'superseded_at' IS NULL
    ORDER BY a.submitted_at DESC NULLS LAST, a.id LIMIT 1;
    v_fresh := r.id IS NOT NULL AND (TG_OP = 'INSERT' OR (r.id IS DISTINCT FROM OLD.form_response_id AND (OLD.signed_at IS NULL OR r.submitted_at > OLD.signed_at)));
  END IF;
  IF v_fresh THEN
    NEW.form_response_id := r.id;
    NEW.signed_at := clock_timestamp();
    NEW.expires_at := public.waiver_end_for_answer(r.id);
    -- An earlier answer on the same form is kept, but no longer counts.
    UPDATE public.form_responses SET superseded_at = now() WHERE form_id = r.form_id AND member_id = NEW.member_id AND id <> r.id AND superseded_at IS NULL;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'expired' AND NEW.status = 'completed' THEN
    RAISE EXCEPTION 'This waiver expired. Open its form and sign it again.' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'completed' AND NEW.waiver_type = 'travel_authorization' AND (TG_OP = 'INSERT' OR OLD.status <> 'completed') THEN
    RAISE EXCEPTION 'Open the travel authorization form and sign it.' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.form_response_id := NULL;
    NEW.expires_at := NULL;
  ELSE
    NEW.form_response_id := OLD.form_response_id;
    NEW.expires_at := OLD.expires_at;
    IF OLD.status = 'completed' THEN NEW.signed_at := OLD.signed_at; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sports_waivers_own_end_date() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sports_waivers_own_end_date ON public.sports_waivers;
CREATE TRIGGER sports_waivers_own_end_date BEFORE INSERT OR UPDATE ON public.sports_waivers
  FOR EACH ROW EXECUTE FUNCTION public.sports_waivers_own_end_date();

-- A waiver that is taken back, expires or is removed takes its answers with it: the form is to do again, in every list.
CREATE OR REPLACE FUNCTION public.sports_waivers_end_answers()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ended integer;
BEGIN
  IF OLD.status = 'completed' AND (TG_OP = 'DELETE' OR NEW.status <> 'completed') THEN
    WITH ended AS (
      UPDATE public.form_responses a SET superseded_at = now() FROM public.forms f
      WHERE f.id = a.form_id AND f.org_id = OLD.org_id AND f.type = OLD.waiver_type AND a.member_id = OLD.member_id AND a.superseded_at IS NULL
      RETURNING a.form_id)
    SELECT count(DISTINCT form_id) INTO v_ended FROM ended;
    IF v_ended > 0 THEN
      UPDATE public.member_profiles SET forms_completed = greatest(coalesce(forms_completed, 0) - v_ended, 0) WHERE id = OLD.member_id;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.sports_waivers_end_answers() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sports_waivers_end_answers ON public.sports_waivers;
CREATE TRIGGER sports_waivers_end_answers AFTER UPDATE OF status OR DELETE ON public.sports_waivers
  FOR EACH ROW EXECUTE FUNCTION public.sports_waivers_end_answers();

CREATE OR REPLACE FUNCTION public.sports_travel_roster_confirm_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_trip public.sports_travel_trips;
  v_waiver boolean;
  v_contact boolean;
BEGIN
  IF NOT coalesce(NEW.confirmed, false) THEN RETURN NEW; END IF;
  -- Confirmed before, and still the same player on the same trip.
  IF TG_OP = 'UPDATE' AND OLD.confirmed AND NEW.member_id = OLD.member_id AND NEW.trip_id = OLD.trip_id THEN RETURN NEW; END IF;

  SELECT * INTO v_trip FROM public.sports_travel_trips WHERE id = NEW.trip_id;
  SELECT btrim(coalesce(mp.emergency_contact_name, '')) <> '' AND btrim(coalesce(mp.emergency_contact_phone, '')) <> ''
    INTO v_contact FROM public.member_profiles mp WHERE mp.id = NEW.member_id AND mp.org_id = v_trip.org_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This player isn''t on the team''s roster.' USING ERRCODE = '23514';
  END IF;
  v_waiver := public.has_signed_travel_authorization(v_trip.org_id, NEW.member_id, v_trip.return_date);

  IF NOT v_waiver AND NOT v_contact THEN
    RAISE EXCEPTION 'This player needs a signed travel authorization and an emergency contact before they can be confirmed.' USING ERRCODE = '23514';
  ELSIF NOT v_waiver THEN
    RAISE EXCEPTION 'This player needs a signed travel authorization that covers the trip before they can be confirmed.' USING ERRCODE = '23514';
  ELSIF NOT v_contact THEN
    RAISE EXCEPTION 'This player needs an emergency contact, with a phone number, before they can be confirmed.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sports_travel_roster_confirm_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sports_travel_roster_confirm_guard ON public.sports_travel_roster;
CREATE TRIGGER sports_travel_roster_confirm_guard BEFORE INSERT OR UPDATE OF confirmed, member_id, trip_id ON public.sports_travel_roster
  FOR EACH ROW EXECUTE FUNCTION public.sports_travel_roster_confirm_guard();
