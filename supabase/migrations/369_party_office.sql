-- 369: before, during and after a party (#237). Needs 368. Safe to run twice.
--
--   * door_mark_id: "ID checked" on an entry. Only that: never a birth date, a
--     number or a photo.
--   * party_ready: what is set and what is missing before the doors open.
--   * party_report: times, peak, refusals, staff and incidents, from the log.
--     Both are for people who manage events or keep the guest list, by role or
--     seat.
--   * guest_contact_clean_up: takes guests' phones and emails away after 30
--     days. Nothing calls it. It stays off until Aman approves the period.
ALTER TABLE public.event_door_log ADD COLUMN IF NOT EXISTS id_checked boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.door_mark_id(p_event_id uuid, p_log_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.door_begin(p_event_id);
  UPDATE public.event_door_log l SET id_checked = true WHERE l.id = p_log_id AND l.event_id = p_event_id AND l.action = 'entry';
  IF NOT FOUND THEN RAISE EXCEPTION 'We couldn''t find that entry.' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('result', 'id_checked', 'log_id', p_log_id) || public.door_counts(p_event_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.runs_party(p_event_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT public.party_door_on(e.org_id) AND (public.has_permission(e.org_id, 'manage_events') OR public.has_permission(e.org_id, 'manage_guest_lists')) FROM public.events e WHERE e.id = p_event_id), false);
$$;

-- Who is named for the night: one-night door access, and shifts when TALAN-9's are there.
CREATE OR REPLACE FUNCTION public.party_people(p_event_id uuid, p_kind text)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v text[] := '{}'; v_more text[];
BEGIN
  IF p_kind = 'door' THEN
    SELECT coalesce(array_agg(DISTINCT m.full_name), '{}') INTO v FROM public.event_access_grants g JOIN public.member_profiles m ON m.org_id = g.org_id AND m.user_id = g.user_id
    WHERE g.event_id = p_event_id AND g.permission = 'scan_tickets' AND g.revoked_at IS NULL;
  END IF;
  IF to_regprocedure('public.event_shift_people(uuid,text)') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(array_agg(DISTINCT m.full_name), ''{}'') FROM public.event_shift_people($1, $2) s JOIN public.member_profiles m ON m.id = s.member_id' INTO v_more USING p_event_id, p_kind;
    v := ARRAY(SELECT DISTINCT x FROM unnest(v || v_more) x ORDER BY x);
  END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.party_ready(p_event_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN public.runs_party(p_event_id) THEN jsonb_build_object(
    'event', e.title, 'starts_at', e.starts_at, 'ends_at', public.ride_event_ends(e.id), 'time_zone', o.timezone,
    'keeps_list', public.has_permission(e.org_id, 'manage_guest_lists'),
    'settings', (SELECT jsonb_build_object('guests_per_member', s.guests_per_member, 'who_may_bring', s.who_may_bring, 'closes_at', s.closes_at, 'capacity', s.capacity, 'host_inside_first', s.host_inside_first) FROM public.event_guest_settings s WHERE s.event_id = e.id),
    'guests', (SELECT count(*) FROM public.event_guests g WHERE g.event_id = e.id AND g.status <> 'removed'),
    'door', to_jsonb(public.party_people(e.id, 'door')), 'monitors', to_jsonb(public.party_people(e.id, 'sober_monitor')),
    'shifts', to_regprocedure('public.event_shift_people(uuid,text)') IS NOT NULL,
    -- Held until someone signs, or high risk and not signed yet.
    'risk_open', coalesce(e.awaiting_risk_approval, false) OR (e.risk_level::text = 'high' AND NOT coalesce(e.risk_approved, false)),
    'counts', public.door_counts(e.id)) END
  FROM public.events e JOIN public.organizations o ON o.id = e.org_id WHERE e.id = p_event_id;
$$;

CREATE OR REPLACE FUNCTION public.party_report(p_event_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH kept AS (
    -- Steps that still stand: an undone one never happened.
    SELECT l.* FROM public.event_door_log l
    WHERE l.event_id = p_event_id AND l.action <> 'undo' AND NOT EXISTS (SELECT 1 FROM public.event_door_log u WHERE u.undoes = l.id)
  ), running AS (
    SELECT created_at, sum(CASE action WHEN 'entry' THEN 1 WHEN 'exit' THEN -1 ELSE 0 END) OVER (ORDER BY seq) AS inside, seq FROM kept
  ), named AS (
    SELECT k.*, coalesce(g.guest_name, m.full_name, r.guest_name, p.full_name, 'Someone') AS who, coalesce(a.full_name, 'Someone at the door') AS by_whom
    FROM kept k LEFT JOIN public.event_guests g ON g.id = k.guest_id LEFT JOIN public.member_profiles m ON m.id = k.member_id LEFT JOIN public.event_rsvps r ON r.id = k.rsvp_id
    LEFT JOIN public.event_pnm_invites i ON i.id = k.invite_id LEFT JOIN public.pnm_leads p ON p.id = i.pnm_id
    LEFT JOIN public.member_profiles a ON a.org_id = k.org_id AND a.user_id = k.actor_id
  )
  SELECT CASE WHEN public.runs_party(p_event_id) THEN jsonb_build_object(
    'first_in', (SELECT min(created_at) FROM kept WHERE action = 'entry'), 'last_step', (SELECT max(created_at) FROM kept),
    'people', (SELECT count(DISTINCT coalesce(guest_id, member_id, invite_id, rsvp_id)) FROM kept WHERE action = 'entry'),
    'members', (SELECT count(DISTINCT member_id) FROM kept WHERE action = 'entry'), 'guests', (SELECT count(DISTINCT coalesce(guest_id, rsvp_id)) FROM kept WHERE action = 'entry'), 'recruits', (SELECT count(DISTINCT invite_id) FROM kept WHERE action = 'entry'),
    'entries', (SELECT count(*) FROM kept WHERE action = 'entry'), 'exits', (SELECT count(*) FROM kept WHERE action = 'exit'), 'ids_checked', (SELECT count(*) FROM kept WHERE action = 'entry' AND id_checked),
    'peak', (SELECT jsonb_build_object('inside', inside, 'at', created_at) FROM running ORDER BY inside DESC, seq LIMIT 1),
    'refusals', coalesce((SELECT jsonb_agg(jsonb_build_object('who', who, 'why', reason, 'at', created_at, 'by', by_whom) ORDER BY seq) FROM named WHERE action = 'refusal'), '[]'),
    'let_in_anyway', coalesce((SELECT jsonb_agg(jsonb_build_object('who', who, 'why', reason, 'at', created_at, 'by', by_whom) ORDER BY seq) FROM named WHERE action = 'entry' AND reason IS NOT NULL), '[]'),
    'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('name', by_whom, 'steps', n) ORDER BY n DESC, by_whom) FROM (SELECT by_whom, count(*) AS n FROM named GROUP BY by_whom) s), '[]'),
    -- Only how many, and only for people who may read incident reports.
    'incidents', CASE WHEN public.has_permission(e.org_id, 'view_incidents') OR public.has_permission(e.org_id, 'manage_incidents') THEN (SELECT count(*) FROM public.incident_reports x WHERE x.event_id = e.id) END) END
  FROM public.events e WHERE e.id = p_event_id;
$$;

CREATE OR REPLACE FUNCTION public.guest_contact_clean_up(p_days integer DEFAULT 30)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_cleaned integer;
BEGIN
  IF p_days IS NULL OR p_days < 1 THEN RAISE EXCEPTION 'Choose how many days.' USING ERRCODE = '22023'; END IF;
  UPDATE public.event_guests g SET guest_phone = NULL, guest_email = NULL
  FROM public.events e WHERE e.id = g.event_id AND num_nonnulls(g.guest_phone, g.guest_email) > 0 AND public.ride_event_ends(e.id) < now() - make_interval(days => p_days);
  GET DIAGNOSTICS v_cleaned = ROW_COUNT;
  RETURN v_cleaned;
END;
$$;

REVOKE ALL ON FUNCTION public.runs_party(uuid), public.party_people(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guest_contact_clean_up(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_contact_clean_up(integer) TO service_role;
REVOKE ALL ON FUNCTION public.door_mark_id(uuid, uuid), public.party_ready(uuid), public.party_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.door_mark_id(uuid, uuid), public.party_ready(uuid), public.party_report(uuid) TO authenticated;
