-- 329: a player is confirmed for a team trip only with a travel authorization
-- and an emergency contact.
--
-- The travel authorization is the sports waiver of that name, signed and still
-- valid on the day the team returns. The emergency contact needs a name and a
-- phone number. The answer says which one is missing, not what is on file.
-- Everyone already confirmed stays confirmed. Additive, safe to run twice.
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
  v_waiver := EXISTS (
    SELECT 1 FROM public.sports_waivers w
    WHERE w.org_id = v_trip.org_id AND w.member_id = NEW.member_id AND w.waiver_type = 'travel_authorization' AND w.status = 'completed'
      AND (w.expires_at IS NULL OR w.expires_at::date >= v_trip.return_date));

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
