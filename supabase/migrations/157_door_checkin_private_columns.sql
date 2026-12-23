-- 157: door check-in keeps working once private member details are locked
-- (Agent 08 follow-up). Safe to run twice.
--
-- Migration 218 (Agent 14) takes six private columns of member_profiles
-- (phone, birthday, three emergency contact columns, officer notes) away from
-- signed-in people. event_door_check_in (migration 150) runs as the signed-in
-- officer and read the whole member row with SELECT *, which would then fail
-- with "permission denied". This replaces it with the same function reading
-- only id and user_id. Nothing else changes: same checks, same results.
--
-- The other Agent 08 functions that read member_profiles were checked: they
-- read only id, user_id or full_name (event_rsvp_set, event_door_check_in's
-- name lookups) or run with the owner's rights (waitlist promotion, survey
-- checks), so they are not affected.

CREATE OR REPLACE FUNCTION public.event_door_check_in(
  p_event_id uuid,
  p_kind text,
  p_target uuid,
  p_method text DEFAULT 'manual'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_event public.events;
  v_method text := CASE WHEN p_method IN ('manual', 'qr', 'rotating_ticket') THEN p_method ELSE 'manual' END;
  v_rsvp public.event_rsvps;
  v_invite public.event_pnm_invites;
  v_member_id uuid;
  v_member_user uuid;
  v_name text;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_event FROM public.events WHERE id = p_event_id;
  IF v_event.id IS NULL THEN
    RAISE EXCEPTION 'We couldn''t find that event.' USING ERRCODE = 'P0002';
  END IF;
  -- The server itself (a verified self check-in code) runs without a person's
  -- session; every signed-in caller must be an officer.
  IF public.is_end_user_session() AND NOT public.is_org_officer(v_event.org_id) THEN
    RAISE EXCEPTION 'Only chapter officers can check people in.' USING ERRCODE = '42501';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RAISE EXCEPTION 'This event was cancelled.' USING ERRCODE = 'P0001';
  END IF;

  IF p_kind = 'pnm' THEN
    SELECT * INTO v_invite FROM public.event_pnm_invites
    WHERE id = p_target AND event_id = p_event_id
    FOR UPDATE;
    IF v_invite.id IS NULL THEN
      RAISE EXCEPTION 'We couldn''t find that recruit on this event''s invite list.' USING ERRCODE = 'P0002';
    END IF;
    SELECT full_name INTO v_name FROM public.pnm_leads WHERE id = v_invite.pnm_id;
    IF v_invite.checked_in THEN
      RETURN jsonb_build_object('result', 'already', 'kind', 'pnm', 'id', v_invite.id,
        'checked_in_at', v_invite.checked_in_at, 'name', v_name);
    END IF;
    UPDATE public.event_pnm_invites
    SET checked_in = true,
        checked_in_at = v_now,
        rsvp_status = CASE WHEN rsvp_status = 'pending' THEN 'going' ELSE rsvp_status END
    WHERE id = v_invite.id;
    RETURN jsonb_build_object('result', 'checked_in', 'kind', 'pnm', 'id', v_invite.id,
      'checked_in_at', v_now, 'name', v_name);
  END IF;

  IF p_kind = 'member' THEN
    -- Only the columns needed: private details (phone, birthday, emergency
    -- contacts, notes) are not readable by signed-in people (migration 218).
    SELECT mp.id, mp.user_id INTO v_member_id, v_member_user FROM public.member_profiles mp
    WHERE mp.id = p_target AND mp.org_id = v_event.org_id;
    IF v_member_id IS NULL THEN
      RAISE EXCEPTION 'That person isn''t a member of this chapter.' USING ERRCODE = 'P0002';
    END IF;
    -- A member who never RSVP'd gets a row first; a second phone doing the
    -- same thing at the same moment simply finds the row.
    INSERT INTO public.event_rsvps (event_id, member_id, user_id, status)
    VALUES (p_event_id, v_member_id, v_member_user, 'going')
    ON CONFLICT (event_id, member_id) DO NOTHING;
    SELECT * INTO v_rsvp FROM public.event_rsvps
    WHERE event_id = p_event_id AND member_id = v_member_id
    FOR UPDATE;
  ELSIF p_kind = 'rsvp' THEN
    SELECT * INTO v_rsvp FROM public.event_rsvps
    WHERE id = p_target AND event_id = p_event_id
    FOR UPDATE;
  ELSE
    RAISE EXCEPTION 'Choose who to check in.' USING ERRCODE = 'P0001';
  END IF;

  IF v_rsvp.id IS NULL THEN
    RAISE EXCEPTION 'We couldn''t find that person on this event.' USING ERRCODE = 'P0002';
  END IF;

  IF v_rsvp.member_id IS NOT NULL THEN
    SELECT full_name INTO v_name FROM public.member_profiles WHERE id = v_rsvp.member_id;
  ELSE
    v_name := v_rsvp.guest_name;
  END IF;

  IF v_rsvp.checked_in THEN
    RETURN jsonb_build_object('result', 'already', 'kind', 'rsvp', 'id', v_rsvp.id,
      'member_id', v_rsvp.member_id, 'checked_in_at', v_rsvp.checked_in_at, 'name', v_name);
  END IF;

  UPDATE public.event_rsvps
  SET checked_in = true, checked_in_at = v_now, check_in_method = v_method
  WHERE id = v_rsvp.id;

  RETURN jsonb_build_object('result', 'checked_in', 'kind', 'rsvp', 'id', v_rsvp.id,
    'member_id', v_rsvp.member_id, 'checked_in_at', v_now, 'name', v_name);
END;
$$;

REVOKE ALL ON FUNCTION public.event_door_check_in(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_door_check_in(uuid, text, uuid, text) TO authenticated, service_role;
