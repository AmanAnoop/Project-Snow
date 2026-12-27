-- 365: a chapter's private list of people to ask an officer about at the door
-- (#235). Needs 364. Safe to run twice.
--
--   * Nobody is refused by it. A match, by name, email or phone, makes the door
--     say "Ask an officer". Whoever keeps the guest list lets them in with a
--     note, or turns them away. Two people can share a name.
--   * Whoever adds a guest isn't told anything: the guest is added as usual.
--   * Each entry needs a reason and a date to look at it again. After that date
--     it stops counting until someone has.
--   * Only people who keep the guest list, by role or seat, can read it. A
--     helper for one night can't, and no other chapter ever does.
--   * It is about this chapter's door. Safe Rides, incident reports and help
--     never read it.
CREATE TABLE IF NOT EXISTS public.chapter_guest_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  email text CHECK (email IS NULL OR length(email) BETWEEN 3 AND 254),
  phone text CHECK (phone IS NULL OR length(regexp_replace(phone, '\D', '', 'g')) BETWEEN 7 AND 15),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  review_on date NOT NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chapter_guest_blocks_org ON public.chapter_guest_blocks (org_id);
CREATE INDEX IF NOT EXISTS idx_fk_chapter_guest_blocks_created_by ON public.chapter_guest_blocks (created_by);
CREATE INDEX IF NOT EXISTS idx_fk_chapter_guest_blocks_updated_by ON public.chapter_guest_blocks (updated_by);

CREATE OR REPLACE FUNCTION public.chapter_guest_blocks_stamp()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    IF auth.uid() IS NOT NULL THEN NEW.created_by := auth.uid(); END IF;
  ELSE
    IF NEW.org_id <> OLD.org_id THEN RAISE EXCEPTION 'An entry stays with its chapter.' USING ERRCODE = '23514'; END IF;
    NEW.created_at := OLD.created_at;
    -- The person who made it may be deleted, but never swapped.
    IF NEW.created_by IS NOT NULL THEN NEW.created_by := OLD.created_by; END IF;
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.review_on IS DISTINCT FROM OLD.review_on) AND NEW.review_on NOT BETWEEN current_date AND current_date + 366 THEN
    RAISE EXCEPTION 'Pick a review date within the next year.' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  IF auth.uid() IS NOT NULL THEN NEW.updated_by := auth.uid(); END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.chapter_guest_blocks_stamp() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS chapter_guest_blocks_stamp ON public.chapter_guest_blocks;
CREATE TRIGGER chapter_guest_blocks_stamp BEFORE INSERT OR UPDATE ON public.chapter_guest_blocks FOR EACH ROW EXECUTE FUNCTION public.chapter_guest_blocks_stamp();

ALTER TABLE public.chapter_guest_blocks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chapter_guest_blocks_keepers ON public.chapter_guest_blocks;
CREATE POLICY chapter_guest_blocks_keepers ON public.chapter_guest_blocks FOR ALL TO authenticated
  USING (org_id IN (SELECT public.my_orgs_with(ARRAY['manage_guest_lists']::text[])))
  WITH CHECK (org_id IN (SELECT public.my_orgs_with(ARRAY['manage_guest_lists']::text[])));
REVOKE ALL ON public.chapter_guest_blocks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chapter_guest_blocks TO authenticated;

-- 'contact' when an email or phone is the same, 'name' when only the name is, null when neither. Called only by the functions below.
CREATE OR REPLACE FUNCTION public.guest_block_match(p_org_id uuid, p_guest_id uuid, p_block_id uuid DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN bool_or(m.contact) THEN 'contact' WHEN bool_or(m.name) THEN 'name' END
  FROM public.event_guests g CROSS JOIN LATERAL (
    SELECT coalesce(lower(btrim(b.email)) = lower(btrim(g.guest_email)), false)
        OR coalesce(right(regexp_replace(b.phone, '\D', '', 'g'), 10) = right(regexp_replace(g.guest_phone, '\D', '', 'g'), 10), false) AS contact,
      lower(regexp_replace(btrim(b.name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(g.guest_name), '\s+', ' ', 'g')) AS name
    FROM public.chapter_guest_blocks b
    WHERE b.org_id = p_org_id AND b.review_on >= current_date AND (p_block_id IS NULL OR b.id = p_block_id)
  ) m WHERE g.id = p_guest_id;
$$;

-- What the officer who is asked sees: why, and whether it is more than the same name.
CREATE OR REPLACE FUNCTION public.guest_block_notes(p_event_id uuid, p_guest_id uuid)
RETURNS TABLE (name text, reason text, matched_by text, review_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT b.name, b.reason, public.guest_block_match(e.org_id, g.id, b.id), b.review_on
  FROM public.event_guests g JOIN public.events e ON e.id = g.event_id JOIN public.chapter_guest_blocks b ON b.org_id = e.org_id
  WHERE g.id = p_guest_id AND g.event_id = p_event_id AND public.has_permission(e.org_id, 'manage_guest_lists')
    AND public.guest_block_match(e.org_id, g.id, b.id) IS NOT NULL;
$$;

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
    -- Someone on the chapter's private list, or only with the same name. A person decides, never this.
    WHEN p.kind = 'guest' AND public.guest_block_match(e.org_id, p.target) IS NOT NULL THEN 'ask_officer'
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

CREATE OR REPLACE FUNCTION public.event_guests_guard_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  v_settings public.event_guest_settings;
  v_count int;
  v_held boolean;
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
  -- Good standing (AJAY-3) comes later. Until it is there this asks nothing, and it never says why.
  IF to_regprocedure('public.standing_blocks(uuid, uuid, text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.standing_blocks($1, (SELECT m.id FROM public.member_profiles m WHERE m.org_id = $1 AND m.user_id = $2 LIMIT 1), ''guest_list'')' INTO v_held USING v_org, v_uid;
    IF v_held THEN RAISE EXCEPTION 'You can''t add guests to this event. Ask an officer.' USING ERRCODE = '42501'; END IF;
  END IF;
  SELECT count(*) INTO v_count FROM public.event_guests g
  WHERE g.event_id = NEW.event_id AND g.host_user_id = v_uid AND g.status <> 'removed';
  IF v_count >= v_settings.guests_per_member THEN
    RAISE EXCEPTION 'You can bring % guest(s) to this event.', v_settings.guests_per_member USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guest_block_match(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guest_block_notes(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guest_block_notes(uuid, uuid) TO authenticated, service_role;
