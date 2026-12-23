-- 152: event capacity is decided by the database, and the waitlist moves up
-- (Agent 08). Additive and safe to run twice.
--
-- Before: the RSVP route trusted the capacity and "going" count sent by the
-- browser, so a direct request could skip the waitlist, and two people taking
-- the last spot at once could both get it.
--
-- Now, whenever a member's RSVP becomes "going", the database locks the event,
-- counts who is going, and puts the member on the waitlist (or refuses, when
-- the event has no waitlist) once the event is full. Officers adding people at
-- the door are not limited. When someone who was going cancels, the person who
-- has waited longest moves up and gets an in-app alert (no text or email).

ALTER TABLE public.event_rsvps ADD COLUMN IF NOT EXISTS waitlisted_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_event_rsvps_event_status ON public.event_rsvps(event_id, status);

CREATE OR REPLACE FUNCTION public.event_lock(p_event_id uuid)
RETURNS void LANGUAGE sql VOLATILE SET search_path = '' AS $$
  SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('event-capacity:' || p_event_id::text, 0));
$$;
REVOKE ALL ON FUNCTION public.event_lock(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_event_rsvps_capacity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_limit integer;
  v_waitlist boolean;
  v_org uuid;
  v_going integer;
BEGIN
  -- clock_timestamp, not now(): the place in line follows the order in which
  -- people got the lock, not when their request started.
  IF NEW.status = 'waitlist' AND NEW.waitlisted_at IS NULL THEN
    NEW.waitlisted_at := clock_timestamp();
  END IF;

  IF NEW.status IS DISTINCT FROM 'going' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM 'going' THEN
    RETURN NEW;
  END IF;

  SELECT rsvp_limit, coalesce(waitlist_enabled, false), org_id
  INTO v_limit, v_waitlist, v_org
  FROM public.events WHERE id = NEW.event_id;

  IF v_limit IS NULL OR v_limit <= 0 THEN
    RETURN NEW;
  END IF;
  -- Server jobs and officers (the door, adding a guest) are not limited.
  IF NOT public.is_end_user_session() OR public.is_org_officer(v_org) THEN
    RETURN NEW;
  END IF;

  PERFORM public.event_lock(NEW.event_id);
  SELECT count(*) INTO v_going FROM public.event_rsvps
  WHERE event_id = NEW.event_id AND status = 'going' AND id IS DISTINCT FROM NEW.id
    -- An RSVP that is about to replace this member's own row (ON CONFLICT)
    -- must not count the member twice.
    AND (NEW.member_id IS NULL OR member_id IS DISTINCT FROM NEW.member_id);

  IF v_going >= v_limit THEN
    IF v_waitlist THEN
      NEW.status := 'waitlist';
      NEW.waitlisted_at := clock_timestamp();
    ELSE
      RAISE EXCEPTION 'This event is full.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_event_rsvps_capacity() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_rsvps_capacity ON public.event_rsvps;
CREATE TRIGGER event_rsvps_capacity BEFORE INSERT OR UPDATE OF status ON public.event_rsvps
  FOR EACH ROW EXECUTE FUNCTION public.trg_event_rsvps_capacity();

-- Someone who was going cancels: move the longest-waiting person up.
CREATE OR REPLACE FUNCTION public.trg_event_rsvps_promote_waitlist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event public.events;
  v_going integer;
  v_next public.event_rsvps;
  v_user uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.status IS DISTINCT FROM 'going' OR NEW.status = 'going') THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' AND OLD.status IS DISTINCT FROM 'going' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_event FROM public.events WHERE id = OLD.event_id;
  IF v_event.id IS NULL OR v_event.rsvp_limit IS NULL OR v_event.rsvp_limit <= 0
     OR v_event.status IN ('cancelled', 'past') THEN
    RETURN NULL;
  END IF;

  PERFORM public.event_lock(OLD.event_id);
  SELECT count(*) INTO v_going FROM public.event_rsvps WHERE event_id = OLD.event_id AND status = 'going';
  IF v_going >= v_event.rsvp_limit THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_next FROM public.event_rsvps
  WHERE event_id = OLD.event_id AND status = 'waitlist'
  ORDER BY coalesce(waitlisted_at, created_at), created_at, id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  IF v_next.id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE public.event_rsvps SET status = 'going' WHERE id = v_next.id;

  v_user := coalesce(v_next.user_id, (SELECT user_id FROM public.member_profiles WHERE id = v_next.member_id));
  IF v_user IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (v_user, v_event.org_id, 'event_waitlist_promoted', 'A spot opened up',
      'You''re now going to ' || v_event.title || '.', '/events/' || v_event.id::text);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_event_rsvps_promote_waitlist() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_rsvps_promote_waitlist ON public.event_rsvps;
CREATE TRIGGER event_rsvps_promote_waitlist AFTER UPDATE OF status OR DELETE ON public.event_rsvps
  FOR EACH ROW EXECUTE FUNCTION public.trg_event_rsvps_promote_waitlist();

-- The member's own RSVP, in one step. Returns the status that was saved and,
-- for the waitlist, the member's place in line.
CREATE OR REPLACE FUNCTION public.event_rsvp_set(p_event_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_event public.events;
  v_member uuid;
  v_saved public.event_rsvps;
  v_place integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Your session has ended. Sign in again.' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('going', 'maybe', 'not_going') THEN
    RAISE EXCEPTION 'Choose going, maybe or can''t go.' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO v_event FROM public.events WHERE id = p_event_id;
  IF v_event.id IS NULL THEN
    RAISE EXCEPTION 'We couldn''t find that event.' USING ERRCODE = 'P0002';
  END IF;
  IF v_event.status IN ('cancelled', 'past') THEN
    RAISE EXCEPTION 'This event isn''t taking RSVPs.' USING ERRCODE = 'P0001';
  END IF;
  IF v_event.rsvp_enabled IS FALSE THEN
    RAISE EXCEPTION 'RSVPs are turned off for this event.' USING ERRCODE = 'P0001';
  END IF;
  SELECT id INTO v_member FROM public.member_profiles
  WHERE org_id = v_event.org_id AND user_id = v_uid
  ORDER BY created_at LIMIT 1;
  IF v_member IS NULL THEN
    RAISE EXCEPTION 'You aren''t on this chapter''s roster yet.' USING ERRCODE = 'P0002';
  END IF;

  -- Someone already waiting who taps "going" again keeps their place.
  INSERT INTO public.event_rsvps (event_id, member_id, user_id, status)
  VALUES (p_event_id, v_member, v_uid, p_status)
  ON CONFLICT (event_id, member_id) DO UPDATE
    SET status = CASE
          WHEN EXCLUDED.status = 'going' AND public.event_rsvps.status = 'waitlist' THEN 'waitlist'
          ELSE EXCLUDED.status END,
        user_id = EXCLUDED.user_id,
        waitlisted_at = CASE
          WHEN public.event_rsvps.status = 'waitlist' AND EXCLUDED.status IN ('going', 'waitlist') THEN public.event_rsvps.waitlisted_at
          WHEN EXCLUDED.status = 'waitlist' THEN EXCLUDED.waitlisted_at
          ELSE NULL END
  RETURNING * INTO v_saved;

  IF v_saved.status = 'waitlist' THEN
    SELECT count(*) + 1 INTO v_place FROM public.event_rsvps
    WHERE event_id = p_event_id AND status = 'waitlist'
      AND (coalesce(waitlisted_at, created_at), created_at, id)
        < (coalesce(v_saved.waitlisted_at, v_saved.created_at), v_saved.created_at, v_saved.id);
  END IF;

  RETURN jsonb_build_object('status', v_saved.status, 'member_id', v_member,
    'waitlisted', v_saved.status = 'waitlist' AND p_status = 'going', 'place', v_place);
END;
$$;
REVOKE ALL ON FUNCTION public.event_rsvp_set(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_rsvp_set(uuid, text) TO authenticated, service_role;
