-- 329: a player is confirmed for a team trip only with a travel authorization
-- and an emergency contact.
--
-- The travel authorization is the sports waiver of that name, completed, with a
-- signing date, and valid through the day the team returns. A signature has to
-- stand behind it: the player's own on the team's travel authorization form, or
-- a paper copy an officer recorded (330). "Completed" by itself is not enough.
-- The emergency contact needs a name and a phone number. The answer says which one is missing, not what is on file.
-- Everyone already confirmed stays confirmed. When a player's own waiver ends
-- is for someone else on the team to set. Additive, safe to run twice.

CREATE OR REPLACE FUNCTION public.has_signed_travel_authorization(p_org_id uuid, p_member_id uuid, p_through date)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sports_waivers w
    WHERE w.org_id = p_org_id AND w.member_id = p_member_id AND w.waiver_type = 'travel_authorization'
      AND w.status = 'completed' AND w.signed_at IS NOT NULL
      AND (w.expires_at IS NULL OR w.expires_at::date >= p_through)
      -- Read by name, because migrations 330 and 331 add these columns.
      AND (to_jsonb(w) ->> 'source' = 'paper' OR EXISTS (
        SELECT 1 FROM public.form_responses r JOIN public.forms f ON f.id = r.form_id
        WHERE f.org_id = p_org_id AND f.type = 'travel_authorization' AND r.member_id = p_member_id
          AND btrim(coalesce(r.signature, '')) <> '' AND to_jsonb(r) ->> 'superseded_at' IS NULL)));
$$;
REVOKE ALL ON FUNCTION public.has_signed_travel_authorization(uuid, uuid, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sports_waivers_own_end_date()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL AND public.is_own_member_profile(NEW.member_id, NEW.org_id) THEN
    NEW.expires_at := CASE WHEN TG_OP = 'UPDATE' THEN OLD.expires_at END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sports_waivers_own_end_date() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sports_waivers_own_end_date ON public.sports_waivers;
CREATE TRIGGER sports_waivers_own_end_date BEFORE INSERT OR UPDATE ON public.sports_waivers
  FOR EACH ROW EXECUTE FUNCTION public.sports_waivers_own_end_date();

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
