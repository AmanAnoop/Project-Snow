-- 150: one server step for checking people in at the door (Agent 08).
-- Additive and safe to run twice.
--
-- Check-in used to write straight from each officer's phone. Two phones
-- scanning the same person at once could both "win", and the second phone
-- never heard that the person was already in. These functions lock the one
-- row being changed, so exactly one call checks the person in and every other
-- call is told when they were checked in.
--
-- The self check-in route (a member scanning the chapter's code) verifies
-- the code and calls this with the server's own key, as it did before.
--
-- Both functions run as the caller (SECURITY INVOKER): the existing row rules
-- on event_rsvps and event_pnm_invites still decide who may write, and the
-- explicit officer check below only refuses earlier with a plain sentence.
-- Points are awarded by the server route only when `result` is 'checked_in',
-- so a person is awarded once however many phones scan them.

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
  v_member public.member_profiles;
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
    SELECT * INTO v_member FROM public.member_profiles
    WHERE id = p_target AND org_id = v_event.org_id;
    IF v_member.id IS NULL THEN
      RAISE EXCEPTION 'That person isn''t a member of this chapter.' USING ERRCODE = 'P0002';
    END IF;
    -- A member who never RSVP'd gets a row first; a second phone doing the
    -- same thing at the same moment simply finds the row.
    INSERT INTO public.event_rsvps (event_id, member_id, user_id, status)
    VALUES (p_event_id, v_member.id, v_member.user_id, 'going')
    ON CONFLICT (event_id, member_id) DO NOTHING;
    SELECT * INTO v_rsvp FROM public.event_rsvps
    WHERE event_id = p_event_id AND member_id = v_member.id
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

-- Undo. Reports whether anything changed, so the screen never pretends.
CREATE OR REPLACE FUNCTION public.event_door_undo_check_in(
  p_event_id uuid,
  p_kind text,
  p_target uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_found uuid;
  v_was boolean;
BEGIN
  SELECT org_id INTO v_org FROM public.events WHERE id = p_event_id;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'We couldn''t find that event.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.is_org_officer(v_org) THEN
    RAISE EXCEPTION 'Only chapter officers can change check-ins.' USING ERRCODE = '42501';
  END IF;

  IF p_kind = 'pnm' THEN
    SELECT id, checked_in INTO v_found, v_was FROM public.event_pnm_invites
    WHERE id = p_target AND event_id = p_event_id FOR UPDATE;
    IF v_found IS NULL THEN
      RAISE EXCEPTION 'We couldn''t find that recruit on this event.' USING ERRCODE = 'P0002';
    END IF;
    IF v_was THEN
      UPDATE public.event_pnm_invites SET checked_in = false, checked_in_at = NULL WHERE id = v_found;
    END IF;
  ELSIF p_kind = 'rsvp' THEN
    SELECT id, checked_in INTO v_found, v_was FROM public.event_rsvps
    WHERE id = p_target AND event_id = p_event_id FOR UPDATE;
    IF v_found IS NULL THEN
      RAISE EXCEPTION 'We couldn''t find that person on this event.' USING ERRCODE = 'P0002';
    END IF;
    IF v_was THEN
      UPDATE public.event_rsvps SET checked_in = false, checked_in_at = NULL, check_in_method = NULL WHERE id = v_found;
    END IF;
  ELSE
    RAISE EXCEPTION 'Choose whose check-in to undo.' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('result', CASE WHEN v_was THEN 'undone' ELSE 'not_checked_in' END,
    'kind', p_kind, 'id', v_found);
END;
$$;

REVOKE ALL ON FUNCTION public.event_door_undo_check_in(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_door_undo_check_in(uuid, text, uuid) TO authenticated, service_role;
