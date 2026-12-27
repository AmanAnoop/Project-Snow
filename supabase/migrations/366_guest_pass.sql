-- 366: a guest's pass, without an account (#236). Needs 365. Safe to run twice.
--
-- The link's secret is worked out by the server from its own key; the table
-- keeps only a keyed hash. All three functions are for the server, which
-- limits how often a phone may ask.
--   * A pass shows its own guest and event, never another guest.
--   * It stops with the event. After that it says only that it is over.
--   * Getting home is separate: any pass of the event opens Safe Rides while
--     rides are open, also for someone who left, was turned away or was taken
--     off the list, and also after the pass itself has stopped.
CREATE OR REPLACE FUNCTION public.guest_pass_set(p_guest_id uuid, p_pass_hash text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH saved AS (
    UPDATE public.event_guests g SET pass_token_hash = p_pass_hash
    FROM public.events e WHERE g.id = p_guest_id AND e.id = g.event_id AND public.party_door_on(e.org_id) AND g.status <> 'removed'
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM saved);
$$;

CREATE OR REPLACE FUNCTION public.guest_pass_view(p_pass_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN x.state IN ('over', 'cancelled', 'removed') THEN jsonb_build_object('state', x.state, 'rides', x.rides)
    ELSE jsonb_build_object('state', x.state, 'rides', x.rides, 'guest', x.guest_name, 'host', x.host, 'event', x.title, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'place', x.location, 'time_zone', x.timezone) END
  FROM (
    SELECT g.guest_name, e.title, e.starts_at, e.ends_at, e.location, o.timezone, public.ride_is_open(e.id) AS rides,
      -- First name only.
      (SELECT split_part(btrim(m.full_name), ' ', 1) FROM public.member_profiles m WHERE m.org_id = e.org_id AND m.user_id = g.host_user_id LIMIT 1) AS host,
      CASE WHEN e.status = 'cancelled' THEN 'cancelled' WHEN now() > public.ride_event_ends(e.id) THEN 'over' WHEN g.status = 'invited' THEN 'ready' ELSE g.status END AS state
    FROM public.event_guests g JOIN public.events e ON e.id = g.event_id JOIN public.organizations o ON o.id = e.org_id
    WHERE g.pass_token_hash = p_pass_hash AND public.party_door_on(e.org_id)
  ) x;
$$;

-- The link for rides home that all passes of an event share. Made the first time someone needs it.
-- p_link_id and p_link_hash are for that first time. Null while rides aren't open.
CREATE OR REPLACE FUNCTION public.guest_pass_ride(p_pass_hash text, p_link_id uuid, p_link_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid; v_link uuid;
BEGIN
  SELECT g.event_id INTO v_event FROM public.event_guests g WHERE g.pass_token_hash = p_pass_hash;
  IF v_event IS NULL OR NOT public.ride_is_open(v_event) THEN RETURN NULL; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('guest-ride:' || v_event::text, 0));
  SELECT l.id INTO v_link FROM public.ride_links l WHERE l.event_id = v_event AND l.kind = 'rider' AND l.label = 'Guest passes' AND l.revoked_at IS NULL AND l.rider_limit IS NULL ORDER BY l.created_at LIMIT 1;
  IF v_link IS NULL THEN
    INSERT INTO public.ride_links (id, event_id, kind, label, token_hash) VALUES (p_link_id, v_event, 'rider', 'Guest passes', p_link_hash) RETURNING id INTO v_link;
  END IF;
  RETURN v_link;
END;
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
    -- A pass is for its event, and stops with it.
    WHEN v_by_pass AND now() > public.ride_event_ends(p_event_id) THEN 'event_over'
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

REVOKE ALL ON FUNCTION public.guest_pass_set(uuid, text), public.guest_pass_view(text), public.guest_pass_ride(text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_pass_set(uuid, text), public.guest_pass_view(text), public.guest_pass_ride(text, uuid, text) TO service_role;
