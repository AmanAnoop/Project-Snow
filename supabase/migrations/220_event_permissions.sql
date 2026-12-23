-- Renumbered from 158 to 220 when combined: production refuses a migration numbered
-- below the last one it applied (219 is on main). See supabase/APPLY_MIGRATIONS.md.
-- 158: events, risk and travel use the shared permission checks, and named
-- helpers get one-night door access (Agent 08). Safe to run twice.
--
-- Uses has_permission() (role plus every seat held, migration 101) and
-- has_event_permission() with one-event grants from set_event_access()
-- (migration 104). The President or owner names door helpers, sober monitors
-- and drivers for one event; their access ends six hours after the event.
--
-- Who gains or loses access:
--   * Door check-in, undo and walk-ins now need scan_tickets for that event.
--     Gain: anyone holding a seat with scan_tickets, and anyone the President
--     or owner gave one-night door access. Lose: treasurer, alumni chair,
--     standards chair, advisor, travel coordinator, equipment manager and
--     safety officer, who passed the old officer check but have no
--     scan_tickets (docs/agents/access-changes.md).
--   * Checking in an invited recruit also still needs officer access (or
--     manage_recruitment): the recruit list stays as private as before, so a
--     one-night helper can check in members and guests, not recruits.
--   * Editing, adding and deleting event polls need manage_events. Lose:
--     treasurer, alumni chair, standards chair, advisor, travel coordinator,
--     equipment manager, safety officer (none could do it through the app).
--   * Survey results (no names) need manage_events. Lose: the same roles.
--   * Trips: manage_travel or edit_roster, the same roles as before, plus
--     seats that carry either permission.
--   * Incident reports: a one-night incidents helper can read and update the
--     reports tied to that one event while their access lasts. Chapter-wide
--     incident access is unchanged.
-- Private records stay at least as private: votes, survey answers and
-- recruit lists are unchanged; deleting incidents stays owner and President.

-- ── Door check-in runs with the owner's rights after its own check ──
-- The check-in guard (062) refuses check-in writes from anyone who is not an
-- officer. The door functions below check scan_tickets themselves and mark
-- the transaction, so a one-night helper's check-in is accepted there and
-- nowhere else (a helper still cannot mark anyone in by writing the table).
CREATE OR REPLACE FUNCTION public.protect_event_rsvp_checkin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_end_user_session()
     OR current_setting('touseos.door_step', true) = 'on'
     OR public.is_org_officer(public.event_org_id(NEW.event_id)) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.checked_in, false) OR NEW.checked_in_at IS NOT NULL THEN
      RAISE EXCEPTION 'check-in is recorded by an officer or a verified ticket' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.checked_in IS DISTINCT FROM OLD.checked_in
       OR NEW.checked_in_at IS DISTINCT FROM OLD.checked_in_at
       OR NEW.check_in_method IS DISTINCT FROM OLD.check_in_method
       OR NEW.event_id IS DISTINCT FROM OLD.event_id
       OR NEW.member_id IS DISTINCT FROM OLD.member_id THEN
      RAISE EXCEPTION 'check-in is recorded by an officer or a verified ticket' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_event_rsvp_checkin() FROM PUBLIC, anon, authenticated;

-- Who may work the door at this event. The server key (a verified self
-- check-in code) has no session and is allowed, as before.
CREATE OR REPLACE FUNCTION public.can_work_event_door(p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT public.is_end_user_session()
    OR public.has_event_permission(p_event_id, 'scan_tickets');
$$;
REVOKE ALL ON FUNCTION public.can_work_event_door(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_work_event_door(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.event_door_check_in(
  p_event_id uuid,
  p_kind text,
  p_target uuid,
  p_method text DEFAULT 'manual'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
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
  -- Same answer for a missing event and someone outside the chapter.
  IF v_event.id IS NULL OR (public.is_end_user_session() AND NOT public.is_org_member(v_event.org_id)) THEN
    RAISE EXCEPTION 'We couldn''t find that event.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.can_work_event_door(p_event_id) THEN
    RAISE EXCEPTION 'Only people working the door can check people in.' USING ERRCODE = '42501';
  END IF;
  IF v_event.status = 'cancelled' THEN
    RAISE EXCEPTION 'This event was cancelled.' USING ERRCODE = 'P0001';
  END IF;

  PERFORM set_config('touseos.door_step', 'on', true);

  IF p_kind = 'pnm' THEN
    -- The recruit list is for officers and recruitment, as before.
    IF public.is_end_user_session()
       AND NOT (public.is_org_officer(v_event.org_id) OR public.has_permission(v_event.org_id, 'manage_recruitment')) THEN
      RAISE EXCEPTION 'Only officers can check in recruits.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_invite FROM public.event_pnm_invites
    WHERE id = p_target AND event_id = p_event_id
    FOR UPDATE;
    IF v_invite.id IS NULL THEN
      RAISE EXCEPTION 'We couldn''t find that recruit on this event''s invite list.' USING ERRCODE = 'P0002';
    END IF;
    SELECT full_name INTO v_name FROM public.pnm_leads WHERE id = v_invite.pnm_id;
    IF v_invite.checked_in THEN
      PERFORM set_config('touseos.door_step', 'off', true);
      RETURN jsonb_build_object('result', 'already', 'kind', 'pnm', 'id', v_invite.id,
        'checked_in_at', v_invite.checked_in_at, 'name', v_name);
    END IF;
    UPDATE public.event_pnm_invites
    SET checked_in = true,
        checked_in_at = v_now,
        rsvp_status = CASE WHEN rsvp_status = 'pending' THEN 'going' ELSE rsvp_status END
    WHERE id = v_invite.id;
    PERFORM set_config('touseos.door_step', 'off', true);
    RETURN jsonb_build_object('result', 'checked_in', 'kind', 'pnm', 'id', v_invite.id,
      'checked_in_at', v_now, 'name', v_name);
  END IF;

  IF p_kind = 'member' THEN
    SELECT mp.id, mp.user_id INTO v_member_id, v_member_user FROM public.member_profiles mp
    WHERE mp.id = p_target AND mp.org_id = v_event.org_id;
    IF v_member_id IS NULL THEN
      RAISE EXCEPTION 'That person isn''t a member of this chapter.' USING ERRCODE = 'P0002';
    END IF;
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
    PERFORM set_config('touseos.door_step', 'off', true);
    RETURN jsonb_build_object('result', 'already', 'kind', 'rsvp', 'id', v_rsvp.id,
      'member_id', v_rsvp.member_id, 'checked_in_at', v_rsvp.checked_in_at, 'name', v_name);
  END IF;

  UPDATE public.event_rsvps
  SET checked_in = true, checked_in_at = v_now, check_in_method = v_method
  WHERE id = v_rsvp.id;
  PERFORM set_config('touseos.door_step', 'off', true);

  RETURN jsonb_build_object('result', 'checked_in', 'kind', 'rsvp', 'id', v_rsvp.id,
    'member_id', v_rsvp.member_id, 'checked_in_at', v_now, 'name', v_name);
END;
$$;
REVOKE ALL ON FUNCTION public.event_door_check_in(uuid, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_door_check_in(uuid, text, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.event_door_undo_check_in(
  p_event_id uuid,
  p_kind text,
  p_target uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_found uuid;
  v_was boolean;
BEGIN
  SELECT org_id INTO v_org FROM public.events WHERE id = p_event_id;
  IF v_org IS NULL OR (public.is_end_user_session() AND NOT public.is_org_member(v_org)) THEN
    RAISE EXCEPTION 'We couldn''t find that event.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.can_work_event_door(p_event_id) THEN
    RAISE EXCEPTION 'Only people working the door can change check-ins.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('touseos.door_step', 'on', true);
  IF p_kind = 'pnm' THEN
    IF public.is_end_user_session()
       AND NOT (public.is_org_officer(v_org) OR public.has_permission(v_org, 'manage_recruitment')) THEN
      RAISE EXCEPTION 'Only officers can change a recruit''s check-in.' USING ERRCODE = '42501';
    END IF;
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
  PERFORM set_config('touseos.door_step', 'off', true);

  RETURN jsonb_build_object('result', CASE WHEN v_was THEN 'undone' ELSE 'not_checked_in' END,
    'kind', p_kind, 'id', v_found);
END;
$$;
REVOKE ALL ON FUNCTION public.event_door_undo_check_in(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_door_undo_check_in(uuid, text, uuid) TO authenticated, service_role;

-- A walk-in guest, added at the door.
CREATE OR REPLACE FUNCTION public.event_door_add_guest(p_event_id uuid, p_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_status text;
  v_name text := left(btrim(coalesce(p_name, '')), 120);
  v_row public.event_rsvps;
BEGIN
  SELECT org_id, status INTO v_org, v_status FROM public.events WHERE id = p_event_id;
  IF v_org IS NULL OR (public.is_end_user_session() AND NOT public.is_org_member(v_org)) THEN
    RAISE EXCEPTION 'We couldn''t find that event.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.can_work_event_door(p_event_id) THEN
    RAISE EXCEPTION 'Only people working the door can add guests.' USING ERRCODE = '42501';
  END IF;
  IF v_status = 'cancelled' THEN
    RAISE EXCEPTION 'This event was cancelled.' USING ERRCODE = 'P0001';
  END IF;
  IF v_name = '' THEN
    RAISE EXCEPTION 'Type the guest''s name.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM set_config('touseos.door_step', 'on', true);
  INSERT INTO public.event_rsvps (event_id, guest_name, status, checked_in, checked_in_at, check_in_method)
  VALUES (p_event_id, v_name, 'going', true, now(), 'manual')
  RETURNING * INTO v_row;
  PERFORM set_config('touseos.door_step', 'off', true);
  RETURN jsonb_build_object('result', 'checked_in', 'kind', 'rsvp', 'id', v_row.id, 'name', v_row.guest_name,
    'checked_in_at', v_row.checked_in_at,
    'row', jsonb_build_object('id', v_row.id, 'member_id', NULL, 'guest_name', v_row.guest_name,
      'status', v_row.status, 'checked_in', true, 'checked_in_at', v_row.checked_in_at));
END;
$$;
REVOKE ALL ON FUNCTION public.event_door_add_guest(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_door_add_guest(uuid, text) TO authenticated, service_role;

-- ── Capacity: door staff and event managers are not limited (152) ──
CREATE OR REPLACE FUNCTION public.event_rsvp_limit_exempt(p_event_id uuid, p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT NOT public.is_end_user_session()
    OR current_setting('touseos.door_step', true) = 'on'
    OR public.is_org_officer(p_org_id)
    OR public.has_permission(p_org_id, 'manage_events')
    OR public.has_event_permission(p_event_id, 'manage_guest_lists');
$$;
REVOKE ALL ON FUNCTION public.event_rsvp_limit_exempt(uuid, uuid) FROM PUBLIC, anon, authenticated;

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
  IF NEW.status = 'waitlist' THEN
    IF TG_OP = 'UPDATE' AND OLD.status = 'waitlist' AND OLD.waitlisted_at IS NOT NULL THEN
      NEW.waitlisted_at := OLD.waitlisted_at;
    ELSIF NEW.waitlisted_at IS NULL OR public.is_end_user_session() THEN
      NEW.waitlisted_at := clock_timestamp();
    END IF;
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
  IF public.event_rsvp_limit_exempt(NEW.event_id, v_org) THEN
    RETURN NEW;
  END IF;

  PERFORM public.event_lock(NEW.event_id);
  SELECT count(*) INTO v_going FROM public.event_rsvps
  WHERE event_id = NEW.event_id AND status = 'going' AND id IS DISTINCT FROM NEW.id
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

-- ── Polls: people who run events edit them ──
DROP POLICY IF EXISTS event_polls_update ON public.event_polls;
CREATE POLICY event_polls_update ON public.event_polls FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_polls.event_id AND public.has_permission(e.org_id, 'manage_events')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_polls.event_id AND public.has_permission(e.org_id, 'manage_events')));
DROP POLICY IF EXISTS event_polls_insert ON public.event_polls;
CREATE POLICY event_polls_insert ON public.event_polls FOR INSERT TO authenticated
  WITH CHECK (EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_polls.event_id AND public.has_permission(e.org_id, 'manage_events')));
DROP POLICY IF EXISTS event_polls_delete ON public.event_polls;
CREATE POLICY event_polls_delete ON public.event_polls FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_polls.event_id AND public.has_permission(e.org_id, 'manage_events')));

-- Poll drafts follow the same rule as events: managers see a draft's polls.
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
    RAISE EXCEPTION 'We couldn''t find that poll.' USING ERRCODE = 'P0002';
  END IF;
  IF v_status = 'draft' AND NOT (public.is_org_officer(v_org) OR public.has_permission(v_org, 'manage_events')) THEN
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

  RETURN jsonb_build_object('id', v_poll.id, 'event_id', v_poll.event_id, 'question', v_poll.question,
    'options', v_poll.options, 'votes', v_counts, 'my_vote', p_option);
END;
$$;
REVOKE ALL ON FUNCTION public.event_poll_vote(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_poll_vote(uuid, integer) TO authenticated, service_role;

-- ── Survey results (no names): people who run events ──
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
  IF v_org IS NULL OR NOT public.has_permission(v_org, 'manage_events') THEN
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

-- ── Trips: manage_travel or edit_roster, roles and seats ──
CREATE OR REPLACE FUNCTION public.can_manage_org_travel(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_permission(p_org_id, 'manage_travel')
    OR public.has_permission(p_org_id, 'edit_roster');
$$;
REVOKE ALL ON FUNCTION public.can_manage_org_travel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_org_travel(uuid) TO authenticated, service_role;

-- ── Incidents: a one-night incidents helper, for that event only ──
DROP POLICY IF EXISTS incident_reports_event_helper_select ON public.incident_reports;
CREATE POLICY incident_reports_event_helper_select ON public.incident_reports FOR SELECT TO authenticated
  USING (event_id IS NOT NULL AND public.has_event_permission(event_id, 'manage_incidents')
    AND EXISTS (SELECT 1 FROM public.events e WHERE e.id = incident_reports.event_id AND e.org_id = incident_reports.org_id));
DROP POLICY IF EXISTS incident_reports_event_helper_update ON public.incident_reports;
CREATE POLICY incident_reports_event_helper_update ON public.incident_reports FOR UPDATE TO authenticated
  USING (event_id IS NOT NULL AND public.has_event_permission(event_id, 'manage_incidents')
    AND EXISTS (SELECT 1 FROM public.events e WHERE e.id = incident_reports.event_id AND e.org_id = incident_reports.org_id))
  WITH CHECK (event_id IS NOT NULL AND public.has_event_permission(event_id, 'manage_incidents')
    AND EXISTS (SELECT 1 FROM public.events e WHERE e.id = incident_reports.event_id AND e.org_id = incident_reports.org_id));

-- ── Attendance rates after a helper's check-in ──
-- Each check-in refreshes the chapter's attendance rates (057). That refresh
-- writes member_profiles.attendance_rate, which the profile guard (063) only
-- lets officers change, so a one-night helper's check-in would fail there.
-- The refresh now marks itself, and the guard lets that one derived column
-- through while the mark is on. Every other field keeps the same rule.
CREATE OR REPLACE FUNCTION public.trg_rsvps_refresh_attendance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event uuid := COALESCE(NEW.event_id, OLD.event_id);
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.checked_in IS NOT DISTINCT FROM OLD.checked_in THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' AND NOT COALESCE(NEW.checked_in, false) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' AND NOT COALESCE(OLD.checked_in, false) THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('touseos.attendance_refresh', 'on', true);
  PERFORM public.refresh_org_attendance_rates((SELECT org_id FROM public.events WHERE id = v_event));
  PERFORM set_config('touseos.attendance_refresh', 'off', true);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_rsvps_refresh_attendance() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.protect_member_profile_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_end_user_session() THEN
    RETURN NEW;
  END IF;

  IF NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'A member profile cannot be moved to another organization'
      USING ERRCODE = '42501';
  END IF;

  IF public.is_org_officer(OLD.org_id) THEN
    RETURN NEW;
  END IF;

  -- The attendance refresh above, changing only the derived rate.
  IF current_setting('touseos.attendance_refresh', true) = 'on'
     AND (to_jsonb(NEW) - 'attendance_rate' - 'updated_at') = (to_jsonb(OLD) - 'attendance_rate' - 'updated_at') THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.membership_status IS DISTINCT FROM OLD.membership_status
     OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.attendance_rate IS DISTINCT FROM OLD.attendance_rate
     OR NEW.forms_completed IS DISTINCT FROM OLD.forms_completed
     OR NEW.forms_required IS DISTINCT FROM OLD.forms_required
     OR NEW.notes IS DISTINCT FROM OLD.notes
  THEN
    RAISE EXCEPTION 'Only an officer can change this field' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_member_profile_fields() FROM PUBLIC, anon, authenticated;
