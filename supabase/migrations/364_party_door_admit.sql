-- 364: one locked way through the party door (#234). Needs 358. Add-only, safe to run twice.
--
-- door_admit() lets in members, guests and recruits. One event at a time: two
-- phones wait for each other, so nobody enters twice, the count never passes
-- the capacity, and every entry is in the log with it.
--   * A pass works once. After that a person at the door decides, by name.
--   * When it is full, letting someone in needs a reason, from someone who
--     keeps the guest list.
--   * A phone sends the same client_key again after a lost answer, and gets the
--     same answer. Nothing happens twice.
-- With the party door on, the older ways in (a ticket scan, the event's own
-- code, the door list) go through it too. With it off they work as before.
--
-- event_occupancy() is the number everyone else reads.
--
-- None of this is asked by Safe Rides, incident reports or help.

CREATE OR REPLACE FUNCTION public.party_door_on(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_settings s WHERE s.key = 'feature_flags' AND s.value -> 'party_door' = 'true'::jsonb)
    AND EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org_id AND o.settings #> '{platform_modules,party_door}' = 'true'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.party_door_on(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.party_door_on(uuid) TO authenticated, service_role;

-- ── Who has left ─────────────────────────────────────────────
-- checked_in keeps meaning "came", for attendance and points. Leaving is apart from it.
ALTER TABLE public.event_rsvps ADD COLUMN IF NOT EXISTS left_at timestamptz;
ALTER TABLE public.event_pnm_invites ADD COLUMN IF NOT EXISTS left_at timestamptz;

CREATE OR REPLACE FUNCTION public.protect_left_at()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Coming in, or taking a check-in back, starts over.
  IF TG_OP = 'UPDATE' AND NEW.checked_in IS DISTINCT FROM OLD.checked_in THEN NEW.left_at := NULL; RETURN NEW; END IF;
  IF public.is_end_user_session() AND current_setting('touseos.door_admit', true) IS DISTINCT FROM 'on'
     AND NEW.left_at IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.left_at END) THEN
    RAISE EXCEPTION 'The door records who left.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_left_at() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_rsvps_protect_left_at ON public.event_rsvps;
CREATE TRIGGER event_rsvps_protect_left_at BEFORE INSERT OR UPDATE ON public.event_rsvps FOR EACH ROW EXECUTE FUNCTION public.protect_left_at();
DROP TRIGGER IF EXISTS event_pnm_invites_protect_left_at ON public.event_pnm_invites;
CREATE TRIGGER event_pnm_invites_protect_left_at BEFORE INSERT OR UPDATE ON public.event_pnm_invites FOR EACH ROW EXECUTE FUNCTION public.protect_left_at();

-- ── The log: also recruits and earlier walk-ins, and written only by the door ─
ALTER TABLE public.event_door_log
  ADD COLUMN IF NOT EXISTS invite_id uuid REFERENCES public.event_pnm_invites(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rsvp_id uuid REFERENCES public.event_rsvps(id) ON DELETE SET NULL,
  -- How the person stood before, so an undo puts exactly that back.
  ADD COLUMN IF NOT EXISTS was text CHECK (was IN ('new', 'inside', 'left', 'turned_away')),
  ADD COLUMN IF NOT EXISTS was_left_at timestamptz,
  -- The order of steps, also when two have the same time.
  ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY;
CREATE INDEX IF NOT EXISTS idx_fk_event_door_log_invite_id ON public.event_door_log (invite_id);
CREATE INDEX IF NOT EXISTS idx_fk_event_door_log_rsvp_id ON public.event_door_log (rsvp_id);
DROP POLICY IF EXISTS event_door_log_insert ON public.event_door_log;
REVOKE INSERT ON public.event_door_log FROM authenticated;

CREATE OR REPLACE FUNCTION public.event_row_org_matches()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.events e WHERE e.id = NEW.event_id AND e.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'That event is not in this chapter.' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'event_door_log' THEN
    -- Asked of new rows only, so deleting a member later is never refused.
    IF NEW.action <> 'undo' AND num_nonnulls(NEW.guest_id, NEW.member_id, NEW.invite_id, NEW.rsvp_id) <> 1 THEN
      RAISE EXCEPTION 'A door action is about one person.' USING ERRCODE = '23514';
    END IF;
    IF NEW.guest_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.event_guests g WHERE g.id = NEW.guest_id AND g.event_id = NEW.event_id
    ) THEN
      RAISE EXCEPTION 'That guest is not on this event.' USING ERRCODE = '23514';
    END IF;
    IF (NEW.invite_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.event_pnm_invites i WHERE i.id = NEW.invite_id AND i.event_id = NEW.event_id))
       OR (NEW.rsvp_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.id = NEW.rsvp_id AND r.event_id = NEW.event_id)) THEN
      RAISE EXCEPTION 'That person is not on this event.' USING ERRCODE = '23514';
    END IF;
    IF NEW.member_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.member_profiles m WHERE m.id = NEW.member_id AND m.org_id = NEW.org_id
    ) THEN
      RAISE EXCEPTION 'That member is not in this chapter.' USING ERRCODE = '23514';
    END IF;
    IF NEW.undoes IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.event_door_log l WHERE l.id = NEW.undoes AND l.event_id = NEW.event_id AND l.action <> 'undo'
    ) THEN
      RAISE EXCEPTION 'Only a door action on this event can be undone.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.event_guests_guard_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  v_settings public.event_guest_settings;
  v_count int;
BEGIN
  -- Server jobs, and a walk-in the door function is letting in.
  IF v_uid IS NULL OR current_setting('touseos.door_admit', true) = 'on' THEN RETURN NEW; END IF;
  SELECT e.org_id INTO v_org FROM public.events e
  WHERE e.id = NEW.event_id AND e.status <> 'cancelled' AND coalesce(e.ends_at, e.starts_at) > now();
  -- Checked before any setting is read, so nothing about another chapter's event shows.
  IF v_org IS NULL OR public.org_role(v_org) IS NULL THEN
    RAISE EXCEPTION 'You can''t add guests to this event.' USING ERRCODE = '42501';
  END IF;
  NEW.added_by := v_uid;
  NEW.status := 'invited';
  NEW.checked_in := false;
  NEW.arrived_at := NULL;
  NEW.left_at := NULL;
  NEW.status_changed_at := NULL;
  NEW.status_changed_by := NULL;
  NEW.pass_token_hash := NULL;

  IF public.has_event_permission(NEW.event_id, 'manage_guest_lists') THEN
    NEW.host_user_id := coalesce(NEW.host_user_id, v_uid);
    IF NOT EXISTS (
      SELECT 1 FROM public.org_members m
      WHERE m.org_id = v_org AND m.user_id = NEW.host_user_id AND m.status NOT IN ('removed', 'pending_invite')
    ) THEN
      RAISE EXCEPTION 'The host must be in this chapter.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  NEW.host_user_id := v_uid;
  -- Serialize one member's adds for one event, so two taps can't pass the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.event_id::text || ':' || v_uid::text, 0));
  SELECT * INTO v_settings FROM public.event_guest_settings s WHERE s.event_id = NEW.event_id;
  IF NOT FOUND THEN
    v_settings.guests_per_member := 1;
    v_settings.who_may_bring := 'members';
    v_settings.closes_at := NULL;
  END IF;
  IF v_settings.who_may_bring = 'nobody' THEN
    RAISE EXCEPTION 'Guests are closed for this event.' USING ERRCODE = '42501';
  END IF;
  IF v_settings.who_may_bring = 'officers' AND NOT (public.has_permission(v_org, 'keep_event_records') OR public.has_permission(v_org, 'manage_events')) THEN
    RAISE EXCEPTION 'Only officers can bring guests to this event.' USING ERRCODE = '42501';
  END IF;
  IF v_settings.closes_at IS NOT NULL AND now() >= v_settings.closes_at THEN
    RAISE EXCEPTION 'The guest list for this event has closed.' USING ERRCODE = '42501';
  END IF;
  SELECT count(*) INTO v_count FROM public.event_guests g
  WHERE g.event_id = NEW.event_id AND g.host_user_id = v_uid AND g.status <> 'removed';
  IF v_count >= v_settings.guests_per_member THEN
    RAISE EXCEPTION 'You can bring % guest(s) to this event.', v_settings.guests_per_member USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- ── Shared pieces, called only by the functions below ────────
-- The older steps, word for word from 220, under names only this file calls.
CREATE OR REPLACE FUNCTION public.event_door_save_check_in(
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
CREATE OR REPLACE FUNCTION public.event_door_save_undo(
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
CREATE OR REPLACE FUNCTION public.event_door_save_guest(p_event_id uuid, p_name text)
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

CREATE OR REPLACE FUNCTION public.door_counts(p_event_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('inside', c.members + c.guests + c.recruits, 'capacity', (SELECT s.capacity FROM public.event_guest_settings s WHERE s.event_id = p_event_id),
    'members', c.members, 'guests', c.guests, 'recruits', c.recruits)
  FROM (SELECT
    (SELECT count(*) FROM public.event_rsvps r WHERE r.event_id = p_event_id AND r.checked_in AND r.left_at IS NULL AND r.member_id IS NOT NULL) AS members,
    -- Walk-ins from before the party door are in event_rsvps. Each guest is in one of the two tables, so counted once.
    (SELECT count(*) FROM public.event_guests g WHERE g.event_id = p_event_id AND g.status = 'inside')
      + (SELECT count(*) FROM public.event_rsvps r WHERE r.event_id = p_event_id AND r.checked_in AND r.left_at IS NULL AND r.member_id IS NULL) AS guests,
    (SELECT count(*) FROM public.event_pnm_invites i WHERE i.event_id = p_event_id AND i.checked_in AND i.left_at IS NULL) AS recruits) c;
$$;

-- One person on this event, however the door knows them. No row when they aren't on it.
CREATE OR REPLACE FUNCTION public.door_person(p_event_id uuid, p_kind text, p_target uuid)
RETURNS TABLE (kind text, target uuid, guest_id uuid, member_id uuid, invite_id uuid, rsvp_id uuid, name text, stands text, left_at timestamptz, host uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE v_member uuid;
BEGIN
  IF p_kind = 'rsvp' THEN
    SELECT r.member_id INTO v_member FROM public.event_rsvps r WHERE r.id = p_target AND r.event_id = p_event_id;
    IF v_member IS NOT NULL THEN p_kind := 'member'; p_target := v_member; END IF;
  END IF;
  IF p_kind = 'member' THEN
    RETURN QUERY SELECT 'member'::text, m.id, NULL::uuid, m.id, NULL::uuid, NULL::uuid, m.full_name,
      CASE WHEN r.checked_in AND r.left_at IS NULL THEN 'inside' WHEN r.checked_in THEN 'left' ELSE 'new' END, r.left_at, NULL::uuid
    FROM public.member_profiles m JOIN public.events e ON e.id = p_event_id AND e.org_id = m.org_id
    LEFT JOIN public.event_rsvps r ON r.event_id = e.id AND r.member_id = m.id WHERE m.id = p_target;
  ELSIF p_kind = 'rsvp' THEN
    RETURN QUERY SELECT 'rsvp'::text, r.id, NULL::uuid, NULL::uuid, NULL::uuid, r.id, r.guest_name,
      CASE WHEN r.checked_in AND r.left_at IS NULL THEN 'inside' WHEN r.checked_in THEN 'left' ELSE 'new' END, r.left_at, NULL::uuid
    FROM public.event_rsvps r WHERE r.id = p_target AND r.event_id = p_event_id;
  ELSIF p_kind = 'recruit' THEN
    RETURN QUERY SELECT 'recruit'::text, i.id, NULL::uuid, NULL::uuid, i.id, NULL::uuid, l.full_name,
      CASE WHEN i.checked_in AND i.left_at IS NULL THEN 'inside' WHEN i.checked_in THEN 'left' ELSE 'new' END, i.left_at, NULL::uuid
    FROM public.event_pnm_invites i JOIN public.pnm_leads l ON l.id = i.pnm_id WHERE i.id = p_target AND i.event_id = p_event_id;
  ELSIF p_kind = 'guest' THEN
    RETURN QUERY SELECT 'guest'::text, g.id, g.id, NULL::uuid, NULL::uuid, NULL::uuid, g.guest_name,
      CASE g.status WHEN 'invited' THEN 'new' ELSE g.status END, g.left_at, g.host_user_id
    FROM public.event_guests g WHERE g.id = p_target AND g.event_id = p_event_id;
  END IF;
END;
$$;

-- Door access, the switch, and then this event's lock until the end of the step.
CREATE OR REPLACE FUNCTION public.door_begin(p_event_id uuid)
RETURNS public.events LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event public.events;
BEGIN
  SELECT * INTO v_event FROM public.events e WHERE e.id = p_event_id;
  IF v_event.id IS NULL OR (public.is_end_user_session() AND NOT public.is_active_org_member(v_event.org_id)) THEN
    RAISE EXCEPTION 'We couldn''t find that event.' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.can_work_event_door(p_event_id) THEN
    RAISE EXCEPTION 'Only people working the door can do this.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.party_door_on(v_event.org_id) THEN
    RAISE EXCEPTION 'The party door isn''t on for this chapter.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('door:' || p_event_id::text, 0));
  RETURN v_event;
END;
$$;

-- What a step with this key already did, or null when the key is new.
CREATE OR REPLACE FUNCTION public.door_seen(p_event_id uuid, p_client_key uuid, p_action text, p_person uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.event_door_log;
BEGIN
  IF p_client_key IS NULL THEN RAISE EXCEPTION 'This phone sent no key for the step. Reload the page.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO l FROM public.event_door_log d WHERE d.event_id = p_event_id AND d.client_key = p_client_key;
  IF l.id IS NULL THEN RETURN NULL; END IF;
  IF l.action <> p_action OR (p_person IS NOT NULL AND p_person IS DISTINCT FROM coalesce(l.guest_id, l.member_id, l.invite_id, l.rsvp_id, l.undoes)) THEN
    RAISE EXCEPTION 'That was already used for another step. Reload the page.' USING ERRCODE = 'P0001';
  END IF;
  RETURN jsonb_build_object('result', CASE l.action WHEN 'entry' THEN 'in' WHEN 'exit' THEN 'left' WHEN 'refusal' THEN 'turned_away' ELSE 'undone' END, 'log_id', l.id, 'repeated', true, 'first', l.was = 'new');
END;
$$;

-- ── Coming in ────────────────────────────────────────────────
-- p_kind: member, guest, recruit, rsvp (an earlier walk-in or reply) or pass (p_pass_hash).
CREATE OR REPLACE FUNCTION public.door_admit(p_event_id uuid, p_kind text, p_target uuid, p_client_key uuid, p_pass_hash text DEFAULT NULL, p_override text DEFAULT NULL, p_method text DEFAULT 'manual')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  e public.events;
  p record;
  v_seen jsonb;
  v_counts jsonb;
  v_why text;
  v_log uuid;
  v_override text := nullif(btrim(left(coalesce(p_override, ''), 300)), '');
  v_by_pass boolean := p_kind = 'pass';
BEGIN
  e := public.door_begin(p_event_id);
  IF e.status = 'cancelled' THEN RAISE EXCEPTION 'This event was cancelled.' USING ERRCODE = 'P0001'; END IF;
  IF v_by_pass THEN
    SELECT g.id INTO p_target FROM public.event_guests g WHERE g.event_id = p_event_id AND g.pass_token_hash = p_pass_hash;
    p_kind := 'guest';
  END IF;
  SELECT * INTO p FROM public.door_person(p_event_id, p_kind, p_target);
  IF p.target IS NULL THEN RETURN jsonb_build_object('result', 'not_on_list') || public.door_counts(p_event_id); END IF;
  v_seen := public.door_seen(p_event_id, p_client_key, 'entry', p.target);
  IF v_seen IS NOT NULL THEN RETURN v_seen || jsonb_build_object('kind', p.kind, 'id', p.target, 'name', p.name) || public.door_counts(p_event_id); END IF;

  v_counts := public.door_counts(p_event_id);
  v_why := CASE
    WHEN p.stands = 'inside' THEN 'already'
    WHEN p.stands = 'removed' THEN 'not_on_list'
    WHEN v_by_pass AND p.stands = 'left' THEN 'used'
    WHEN v_override IS NOT NULL THEN NULL
    WHEN p.stands = 'turned_away' THEN 'turned_away'
    WHEN (v_counts ->> 'inside')::int >= (v_counts ->> 'capacity')::int THEN 'full'
    WHEN p.host IS NOT NULL AND EXISTS (SELECT 1 FROM public.event_guest_settings s WHERE s.event_id = p_event_id AND s.host_inside_first)
      AND NOT EXISTS (SELECT 1 FROM public.event_rsvps r JOIN public.member_profiles m ON m.id = r.member_id
        WHERE r.event_id = p_event_id AND m.user_id = p.host AND r.checked_in AND r.left_at IS NULL) THEN 'host_outside'
  END;
  IF v_why IS NOT NULL THEN
    RETURN jsonb_build_object('result', v_why, 'kind', p.kind, 'id', p.target, 'name', p.name, 'left_at', p.left_at) || v_counts;
  END IF;
  -- A reason only counts from someone who keeps the guest list.
  IF v_override IS NOT NULL AND public.is_end_user_session() AND NOT public.has_event_permission(p_event_id, 'manage_guest_lists') THEN
    RAISE EXCEPTION 'Ask someone who keeps the guest list to let them in.' USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('touseos.door_admit', 'on', true);
  IF p.kind = 'guest' THEN
    UPDATE public.event_guests g SET status = 'inside', checked_in = true, arrived_at = coalesce(g.arrived_at, now()), left_at = NULL, status_changed_at = now(), status_changed_by = auth.uid() WHERE g.id = p.target;
  ELSIF p.stands = 'left' THEN
    UPDATE public.event_rsvps r SET left_at = NULL WHERE r.event_id = p_event_id AND (r.id = p.rsvp_id OR r.member_id = p.member_id);
    UPDATE public.event_pnm_invites i SET left_at = NULL WHERE i.id = p.invite_id;
  ELSE
    PERFORM public.event_door_save_check_in(p_event_id, CASE p.kind WHEN 'recruit' THEN 'pnm' ELSE p.kind END, p.target, p_method);
  END IF;
  PERFORM set_config('touseos.door_admit', 'off', true);
  INSERT INTO public.event_door_log (org_id, event_id, guest_id, member_id, invite_id, rsvp_id, action, reason, was, was_left_at, client_key)
  VALUES (e.org_id, p_event_id, p.guest_id, p.member_id, p.invite_id, p.rsvp_id, 'entry', v_override, p.stands, p.left_at, p_client_key) RETURNING id INTO v_log;
  RETURN jsonb_build_object('result', 'in', 'kind', p.kind, 'id', p.target, 'name', p.name, 'log_id', v_log, 'first', p.stands = 'new') || public.door_counts(p_event_id);
END;
$$;

-- Someone who is on no list. They are added and let in together, or neither.
CREATE OR REPLACE FUNCTION public.door_walk_in(p_event_id uuid, p_name text, p_client_key uuid, p_override text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  e public.events;
  v_name text := left(btrim(coalesce(p_name, '')), 120);
  v_id uuid;
  v_seen jsonb;
  v_answer jsonb;
BEGIN
  e := public.door_begin(p_event_id);
  v_seen := public.door_seen(p_event_id, p_client_key, 'entry', NULL);
  IF v_seen IS NOT NULL THEN
    RETURN v_seen || jsonb_build_object('kind', 'guest', 'id', (SELECT l.guest_id FROM public.event_door_log l WHERE l.id = (v_seen ->> 'log_id')::uuid), 'name', v_name) || public.door_counts(p_event_id);
  END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Type the guest''s name.' USING ERRCODE = 'P0001'; END IF;
  PERFORM set_config('touseos.door_admit', 'on', true);
  INSERT INTO public.event_guests (event_id, guest_name, added_by) VALUES (p_event_id, v_name, auth.uid()) RETURNING id INTO v_id;
  PERFORM set_config('touseos.door_admit', 'off', true);
  v_answer := public.door_admit(p_event_id, 'guest', v_id, p_client_key, NULL, p_override);
  IF v_answer ->> 'result' <> 'in' THEN
    DELETE FROM public.event_guests g WHERE g.id = v_id;
    v_answer := v_answer - 'id';
  END IF;
  RETURN v_answer;
END;
$$;

-- ── Leaving, turning away, and taking a step back ────────────
CREATE OR REPLACE FUNCTION public.door_leave(p_event_id uuid, p_kind text, p_target uuid, p_client_key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.events; p record; v_seen jsonb; v_log uuid;
BEGIN
  e := public.door_begin(p_event_id);
  SELECT * INTO p FROM public.door_person(p_event_id, p_kind, p_target);
  IF p.target IS NULL THEN RETURN jsonb_build_object('result', 'not_on_list') || public.door_counts(p_event_id); END IF;
  v_seen := public.door_seen(p_event_id, p_client_key, 'exit', p.target);
  IF v_seen IS NULL AND p.stands <> 'inside' THEN RETURN jsonb_build_object('result', 'not_inside', 'kind', p.kind, 'id', p.target, 'name', p.name) || public.door_counts(p_event_id); END IF;
  IF v_seen IS NULL THEN
    PERFORM set_config('touseos.door_admit', 'on', true);
    UPDATE public.event_guests g SET status = 'left', left_at = now(), status_changed_at = now(), status_changed_by = auth.uid() WHERE g.id = p.guest_id;
    UPDATE public.event_rsvps r SET left_at = now() WHERE r.event_id = p_event_id AND (r.id = p.rsvp_id OR r.member_id = p.member_id);
    UPDATE public.event_pnm_invites i SET left_at = now() WHERE i.id = p.invite_id;
    PERFORM set_config('touseos.door_admit', 'off', true);
    INSERT INTO public.event_door_log (org_id, event_id, guest_id, member_id, invite_id, rsvp_id, action, was, client_key)
    VALUES (e.org_id, p_event_id, p.guest_id, p.member_id, p.invite_id, p.rsvp_id, 'exit', 'inside', p_client_key) RETURNING id INTO v_log;
    v_seen := jsonb_build_object('result', 'left', 'log_id', v_log);
  END IF;
  RETURN v_seen || jsonb_build_object('kind', p.kind, 'id', p.target, 'name', p.name) || public.door_counts(p_event_id);
END;
$$;

-- A person at the door decides this, never the app. It is about this door tonight, and about nothing else.
CREATE OR REPLACE FUNCTION public.door_turn_away(p_event_id uuid, p_kind text, p_target uuid, p_client_key uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.events; p record; v_seen jsonb; v_log uuid;
BEGIN
  e := public.door_begin(p_event_id);
  IF btrim(coalesce(p_reason, '')) = '' THEN RAISE EXCEPTION 'Say why, in a few words.' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO p FROM public.door_person(p_event_id, p_kind, p_target);
  IF p.target IS NULL THEN RETURN jsonb_build_object('result', 'not_on_list') || public.door_counts(p_event_id); END IF;
  v_seen := public.door_seen(p_event_id, p_client_key, 'refusal', p.target);
  IF v_seen IS NULL AND p.stands = 'inside' THEN RAISE EXCEPTION 'They are already inside.' USING ERRCODE = 'P0001'; END IF;
  IF v_seen IS NULL THEN
    UPDATE public.event_guests g SET status = 'turned_away', status_changed_at = now(), status_changed_by = auth.uid() WHERE g.id = p.guest_id;
    INSERT INTO public.event_door_log (org_id, event_id, guest_id, member_id, invite_id, rsvp_id, action, reason, was, was_left_at, client_key)
    VALUES (e.org_id, p_event_id, p.guest_id, p.member_id, p.invite_id, p.rsvp_id, 'refusal', left(btrim(p_reason), 300), CASE WHEN p.stands = 'removed' THEN 'new' ELSE p.stands END, p.left_at, p_client_key) RETURNING id INTO v_log;
    v_seen := jsonb_build_object('result', 'turned_away', 'log_id', v_log);
  END IF;
  RETURN v_seen || jsonb_build_object('kind', p.kind, 'id', p.target, 'name', p.name) || public.door_counts(p_event_id);
END;
$$;

-- Puts the person back to how they stood before that step. Only their latest step, and only once.
CREATE OR REPLACE FUNCTION public.door_undo(p_event_id uuid, p_log_id uuid, p_client_key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.events; l public.event_door_log; v_seen jsonb; v_rsvp uuid; v_log uuid;
BEGIN
  e := public.door_begin(p_event_id);
  v_seen := public.door_seen(p_event_id, p_client_key, 'undo', p_log_id);
  IF v_seen IS NOT NULL THEN RETURN v_seen || public.door_counts(p_event_id); END IF;
  SELECT * INTO l FROM public.event_door_log d WHERE d.id = p_log_id AND d.event_id = p_event_id AND d.action <> 'undo';
  IF l.id IS NULL THEN RAISE EXCEPTION 'We couldn''t find that step.' USING ERRCODE = 'P0002'; END IF;
  IF num_nonnulls(l.guest_id, l.member_id, l.invite_id, l.rsvp_id) = 0 THEN RAISE EXCEPTION 'That person''s record is gone, so this can''t be undone.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (SELECT 1 FROM public.event_door_log d WHERE d.undoes = l.id) THEN RAISE EXCEPTION 'That was already undone.' USING ERRCODE = 'P0001'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.event_door_log d
    WHERE d.event_id = p_event_id AND d.action <> 'undo' AND d.id <> l.id AND d.seq > l.seq
      AND (d.guest_id = l.guest_id OR d.member_id = l.member_id OR d.invite_id = l.invite_id OR d.rsvp_id = l.rsvp_id)
      AND NOT EXISTS (SELECT 1 FROM public.event_door_log u WHERE u.undoes = d.id)
  ) THEN RAISE EXCEPTION 'Something happened after that. Undo the latest step first.' USING ERRCODE = 'P0001'; END IF;

  PERFORM set_config('touseos.door_admit', 'on', true);
  IF l.guest_id IS NOT NULL THEN
    UPDATE public.event_guests g SET status = CASE l.was WHEN 'new' THEN 'invited' ELSE l.was END, checked_in = l.was IN ('inside', 'left'),
      arrived_at = CASE WHEN l.was IN ('inside', 'left') THEN g.arrived_at END, left_at = l.was_left_at, status_changed_at = now(), status_changed_by = auth.uid() WHERE g.id = l.guest_id;
  ELSIF l.action <> 'refusal' THEN
    IF l.was = 'new' THEN
      IF l.invite_id IS NOT NULL THEN
        PERFORM public.event_door_save_undo(p_event_id, 'pnm', l.invite_id);
      ELSE
        SELECT r.id INTO v_rsvp FROM public.event_rsvps r WHERE r.event_id = p_event_id AND (r.id = l.rsvp_id OR r.member_id = l.member_id);
        PERFORM public.event_door_save_undo(p_event_id, 'rsvp', v_rsvp);
      END IF;
    ELSE
      UPDATE public.event_rsvps r SET left_at = l.was_left_at WHERE r.event_id = p_event_id AND (r.id = l.rsvp_id OR r.member_id = l.member_id);
      UPDATE public.event_pnm_invites i SET left_at = l.was_left_at WHERE i.id = l.invite_id;
    END IF;
  END IF;
  PERFORM set_config('touseos.door_admit', 'off', true);
  INSERT INTO public.event_door_log (org_id, event_id, action, undoes, client_key) VALUES (e.org_id, p_event_id, 'undo', l.id, p_client_key) RETURNING id INTO v_log;
  RETURN jsonb_build_object('result', 'undone', 'log_id', v_log) || public.door_counts(p_event_id);
END;
$$;

-- ── The older ways in ────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.event_door_check_in(p_event_id uuid, p_kind text, p_target uuid, p_method text DEFAULT 'manual')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a jsonb; v_id uuid; v_at timestamptz; v_member uuid;
BEGIN
  IF NOT public.party_door_on((SELECT e.org_id FROM public.events e WHERE e.id = p_event_id)) THEN
    RETURN public.event_door_save_check_in(p_event_id, p_kind, p_target, p_method);
  END IF;
  a := public.door_admit(p_event_id, CASE p_kind WHEN 'pnm' THEN 'recruit' ELSE p_kind END, p_target, gen_random_uuid(), NULL, NULL, p_method);
  IF a ->> 'result' NOT IN ('in', 'already') THEN
    RAISE EXCEPTION '%', CASE a ->> 'result' WHEN 'full' THEN 'It is full. Ask someone at the door.' WHEN 'not_on_list' THEN 'We couldn''t find that person on this event.' ELSE 'Ask someone at the door.' END USING ERRCODE = 'P0001';
  END IF;
  IF p_kind = 'pnm' THEN
    SELECT i.id, i.checked_in_at INTO v_id, v_at FROM public.event_pnm_invites i WHERE i.id = p_target;
  ELSE
    SELECT r.id, r.checked_in_at, r.member_id INTO v_id, v_at, v_member FROM public.event_rsvps r WHERE r.event_id = p_event_id AND (r.id = p_target OR r.member_id = p_target);
  END IF;
  -- Coming back in is "already", so points are given once.
  RETURN jsonb_build_object('result', CASE WHEN (a ->> 'first')::boolean THEN 'checked_in' ELSE 'already' END,
    'kind', CASE p_kind WHEN 'pnm' THEN 'pnm' ELSE 'rsvp' END, 'id', v_id, 'member_id', v_member, 'checked_in_at', v_at, 'name', a ->> 'name');
END;
$$;

CREATE OR REPLACE FUNCTION public.event_door_undo_check_in(p_event_id uuid, p_kind text, p_target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE p record; v_log uuid;
BEGIN
  IF public.party_door_on((SELECT e.org_id FROM public.events e WHERE e.id = p_event_id)) THEN
    PERFORM public.door_begin(p_event_id);
    SELECT * INTO p FROM public.door_person(p_event_id, CASE p_kind WHEN 'pnm' THEN 'recruit' ELSE p_kind END, p_target);
    SELECT d.id INTO v_log FROM public.event_door_log d
    WHERE d.event_id = p_event_id AND d.action = 'entry' AND (d.member_id = p.member_id OR d.invite_id = p.invite_id OR d.rsvp_id = p.rsvp_id)
      AND NOT EXISTS (SELECT 1 FROM public.event_door_log u WHERE u.undoes = d.id) ORDER BY d.seq DESC LIMIT 1;
    IF v_log IS NOT NULL THEN
      PERFORM public.door_undo(p_event_id, v_log, gen_random_uuid());
      RETURN jsonb_build_object('result', 'undone', 'kind', p_kind, 'id', p_target);
    END IF;
  END IF;
  RETURN public.event_door_save_undo(p_event_id, p_kind, p_target);
END;
$$;

CREATE OR REPLACE FUNCTION public.event_door_add_guest(p_event_id uuid, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a jsonb;
BEGIN
  IF NOT public.party_door_on((SELECT e.org_id FROM public.events e WHERE e.id = p_event_id)) THEN RETURN public.event_door_save_guest(p_event_id, p_name); END IF;
  a := public.door_walk_in(p_event_id, p_name, gen_random_uuid());
  IF a ->> 'result' <> 'in' THEN RAISE EXCEPTION 'It is full. Ask someone who keeps the guest list.' USING ERRCODE = 'P0001'; END IF;
  RETURN jsonb_build_object('result', 'checked_in', 'kind', 'guest', 'id', a -> 'id', 'name', a -> 'name', 'checked_in_at', now(), 'row', NULL);
END;
$$;

-- ── The number everyone reads ────────────────────────────────
-- Null for anyone who doesn't work the door or manage events.
CREATE OR REPLACE FUNCTION public.event_occupancy(p_event_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN NOT public.is_end_user_session() OR public.can_run_event_door(p_event_id)
      OR public.has_permission((SELECT e.org_id FROM public.events e WHERE e.id = p_event_id), 'manage_events')
    THEN public.door_counts(p_event_id) END;
$$;

REVOKE ALL ON FUNCTION public.event_door_save_check_in(uuid, text, uuid, text), public.event_door_save_undo(uuid, text, uuid), public.event_door_save_guest(uuid, text),
  public.door_counts(uuid), public.door_person(uuid, text, uuid), public.door_begin(uuid), public.door_seen(uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.door_admit(uuid, text, uuid, uuid, text, text, text), public.door_walk_in(uuid, text, uuid, text), public.door_leave(uuid, text, uuid, uuid),
  public.door_turn_away(uuid, text, uuid, uuid, text), public.door_undo(uuid, uuid, uuid), public.event_occupancy(uuid),
  public.event_door_check_in(uuid, text, uuid, text), public.event_door_undo_check_in(uuid, text, uuid), public.event_door_add_guest(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.door_admit(uuid, text, uuid, uuid, text, text, text), public.door_walk_in(uuid, text, uuid, text), public.door_leave(uuid, text, uuid, uuid),
  public.door_turn_away(uuid, text, uuid, uuid, text), public.door_undo(uuid, uuid, uuid), public.event_occupancy(uuid),
  public.event_door_check_in(uuid, text, uuid, text), public.event_door_undo_check_in(uuid, text, uuid), public.event_door_add_guest(uuid, text) TO authenticated, service_role;
