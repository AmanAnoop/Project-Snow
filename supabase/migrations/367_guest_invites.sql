-- 367: one link a host shares, and taking a guest off the list (#237). Needs 366. Safe to run twice.
--
-- A guest who opens the link types their own name and becomes that host's
-- guest, inside the same limit, closing time and rules as when the host adds
-- them. The secret is worked out by the server; the table keeps a keyed hash.
CREATE TABLE IF NOT EXISTS public.event_guest_invites (
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  host_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, host_user_id)
);
CREATE INDEX IF NOT EXISTS idx_fk_event_guest_invites_host ON public.event_guest_invites (host_user_id);
ALTER TABLE public.event_guest_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_guest_invites FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.event_guest_invites TO service_role;

-- Whether this member may bring one more guest, or the reason in words. One at a time for each member, so two taps can't
-- pass the limit. With no settings row: one guest each, members may bring, no closing time.
CREATE OR REPLACE FUNCTION public.check_guest_room(p_event_id uuid, p_host uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_org uuid := (SELECT e.org_id FROM public.events e WHERE e.id = p_event_id);
  s public.event_guest_settings;
  v_each int; v_who text; v_count int; v_held boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_event_id::text || ':' || p_host::text, 0));
  SELECT * INTO s FROM public.event_guest_settings x WHERE x.event_id = p_event_id;
  v_each := coalesce(s.guests_per_member, 1);
  v_who := coalesce(s.who_may_bring, 'members');
  IF v_who = 'nobody' THEN RAISE EXCEPTION 'Guests are closed for this event.' USING ERRCODE = '42501'; END IF;
  IF v_who = 'officers' AND NOT EXISTS (
    SELECT 1 FROM public.org_permission_holders(v_org, 'keep_event_records') h(id) WHERE h.id = p_host
    UNION ALL SELECT 1 FROM public.org_permission_holders(v_org, 'manage_events') h(id) WHERE h.id = p_host) THEN
    RAISE EXCEPTION 'Only officers can bring guests to this event.' USING ERRCODE = '42501';
  END IF;
  IF s.closes_at IS NOT NULL AND now() >= s.closes_at THEN RAISE EXCEPTION 'The guest list for this event has closed.' USING ERRCODE = '42501'; END IF;
  -- Good standing (AJAY-3) comes later. Until it is there this asks nothing, and it never says why.
  IF to_regprocedure('public.standing_blocks(uuid, uuid, text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.standing_blocks($1, (SELECT m.id FROM public.member_profiles m WHERE m.org_id = $1 AND m.user_id = $2 LIMIT 1), ''guest_list'')' INTO v_held USING v_org, p_host;
    IF v_held THEN RAISE EXCEPTION 'You can''t add guests to this event. Ask an officer.' USING ERRCODE = '42501'; END IF;
  END IF;
  SELECT count(*) INTO v_count FROM public.event_guests g WHERE g.event_id = p_event_id AND g.host_user_id = p_host AND g.status <> 'removed';
  IF v_count >= v_each THEN RAISE EXCEPTION 'You can bring % guest(s) to this event.', v_each USING ERRCODE = '42501'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.event_guests_guard_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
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
  PERFORM public.check_guest_room(NEW.event_id, v_uid);
  RETURN NEW;
END;
$$;

-- What the link shows before anyone joins: the event and the host's first name.
CREATE OR REPLACE FUNCTION public.guest_invite_view(p_token_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('event', e.title, 'starts_at', e.starts_at, 'time_zone', o.timezone, 'host', split_part(btrim(m.full_name), ' ', 1))
  FROM public.event_guest_invites i JOIN public.events e ON e.id = i.event_id JOIN public.organizations o ON o.id = e.org_id
  JOIN public.org_members om ON om.org_id = e.org_id AND om.user_id = i.host_user_id AND public.is_seat_eligible_status(om.status::text)
  LEFT JOIN public.member_profiles m ON m.org_id = e.org_id AND m.user_id = i.host_user_id
  WHERE i.token_hash = p_token_hash AND public.party_door_on(e.org_id) AND e.status <> 'cancelled' AND now() < public.ride_event_ends(e.id) LIMIT 1;
$$;

-- p_guest_id is made by the guest's phone, so sending the form again after a lost answer finds the same guest.
CREATE OR REPLACE FUNCTION public.guest_invite_join(p_token_hash text, p_guest_id uuid, p_name text, p_phone text, p_email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE i public.event_guest_invites; g public.event_guests; v_name text := left(btrim(coalesce(p_name, '')), 120);
BEGIN
  IF public.guest_invite_view(p_token_hash) IS NULL THEN RAISE EXCEPTION 'This link doesn''t work any more. Ask the person who sent it.' USING ERRCODE = 'P0001'; END IF;
  IF v_name = '' THEN RAISE EXCEPTION 'Type your name.' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO i FROM public.event_guest_invites x WHERE x.token_hash = p_token_hash;
  PERFORM pg_advisory_xact_lock(hashtextextended(i.event_id::text || ':' || i.host_user_id::text, 0));
  SELECT * INTO g FROM public.event_guests x WHERE x.id = p_guest_id;
  IF g.id IS NOT NULL THEN
    IF g.event_id = i.event_id AND g.host_user_id = i.host_user_id AND g.status <> 'removed' THEN RETURN g.id; END IF;
    RAISE EXCEPTION 'Reload the page and try again.' USING ERRCODE = 'P0001';
  END IF;
  BEGIN
    PERFORM public.check_guest_room(i.event_id, i.host_user_id);
  EXCEPTION WHEN insufficient_privilege THEN
    -- The host's own reasons are for the host.
    RAISE EXCEPTION 'There is no room on this list right now. Ask the person who sent you the link.' USING ERRCODE = 'P0001';
  END;
  INSERT INTO public.event_guests (id, event_id, guest_name, guest_phone, guest_email, host_user_id) VALUES (p_guest_id, i.event_id, v_name, nullif(btrim(left(p_phone, 40)), ''), nullif(btrim(left(p_email, 254)), ''), i.host_user_id);
  RETURN p_guest_id;
END;
$$;

-- Off the list, by the host or whoever keeps it. Not once they have been at the door: that is the door's record.
-- p_back puts someone back who was just taken off, when there is still room.
CREATE OR REPLACE FUNCTION public.guest_remove(p_guest_id uuid, p_back boolean DEFAULT false)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE g public.event_guests; v_org uuid;
BEGIN
  SELECT * INTO g FROM public.event_guests x WHERE x.id = p_guest_id FOR UPDATE;
  SELECT e.org_id INTO v_org FROM public.events e WHERE e.id = g.event_id;
  IF v_org IS NULL OR NOT public.is_active_org_member(v_org) OR NOT (g.host_user_id = (SELECT auth.uid()) OR public.has_event_permission(g.event_id, 'manage_guest_lists')) THEN
    RAISE EXCEPTION 'We couldn''t find that guest.' USING ERRCODE = 'P0002';
  END IF;
  IF p_back THEN
    IF g.status = 'removed' THEN
      IF g.host_user_id IS NOT NULL AND NOT public.has_event_permission(g.event_id, 'manage_guest_lists') THEN PERFORM public.check_guest_room(g.event_id, g.host_user_id); END IF;
      UPDATE public.event_guests x SET status = 'invited', status_changed_at = now(), status_changed_by = auth.uid() WHERE x.id = g.id;
    END IF;
    RETURN true;
  END IF;
  IF g.status = 'removed' THEN RETURN true; END IF;
  IF g.status <> 'invited' OR EXISTS (SELECT 1 FROM public.event_door_log l WHERE l.guest_id = g.id AND NOT EXISTS (SELECT 1 FROM public.event_door_log u WHERE u.undoes = l.id)) THEN
    RAISE EXCEPTION 'They have already been at the door, so they stay on the list.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.event_guests x SET status = 'removed', status_changed_at = now(), status_changed_by = auth.uid() WHERE x.id = g.id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.check_guest_room(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guest_invite_view(text), public.guest_invite_join(text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_invite_view(text), public.guest_invite_join(text, uuid, text, text, text) TO service_role;
REVOKE ALL ON FUNCTION public.guest_remove(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guest_remove(uuid, boolean) TO authenticated, service_role;
