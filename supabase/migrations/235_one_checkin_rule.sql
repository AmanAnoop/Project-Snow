-- 235: a check-in follows one rule, however it is written.
--
-- The door functions (migration 220) need scan_tickets. The guard on
-- event_rsvps now asks for the same permission across the chapter when a
-- check-in is written to the table itself, and refuses a cancelled event with
-- the same sentence as the door. One-night helpers use the door screen.
-- RSVPs without a check-in are unchanged. Safe to run twice.
CREATE OR REPLACE FUNCTION public.protect_event_rsvp_checkin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_changes boolean;
  v_event public.events;
BEGIN
  -- The door functions have already checked. The server key records a verified
  -- self check-in.
  IF NOT public.is_end_user_session() OR current_setting('touseos.door_step', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_changes := COALESCE(NEW.checked_in, false) OR NEW.checked_in_at IS NOT NULL OR NEW.check_in_method IS NOT NULL;
  ELSE
    -- Moving a row to another event or person moves its check-in too.
    v_changes := NEW.checked_in IS DISTINCT FROM OLD.checked_in
      OR NEW.checked_in_at IS DISTINCT FROM OLD.checked_in_at
      OR NEW.check_in_method IS DISTINCT FROM OLD.check_in_method
      OR NEW.event_id IS DISTINCT FROM OLD.event_id
      OR NEW.member_id IS DISTINCT FROM OLD.member_id;
  END IF;
  IF NOT v_changes THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_event FROM public.events WHERE id = NEW.event_id;
  IF NOT public.has_permission(v_event.org_id, 'scan_tickets')
     OR (TG_OP = 'UPDATE' AND NOT public.has_permission(public.event_org_id(OLD.event_id), 'scan_tickets')) THEN
    RAISE EXCEPTION 'Only people working the door can check people in.' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(NEW.checked_in, false) AND v_event.status = 'cancelled' THEN
    RAISE EXCEPTION 'This event was cancelled.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_event_rsvp_checkin() FROM PUBLIC, anon, authenticated;
