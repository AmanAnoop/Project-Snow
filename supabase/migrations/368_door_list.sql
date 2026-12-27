-- 368: what a phone at the party door shows (#237). Needs 367. Safe to run twice.
--
-- Names and how each person stands, for whoever works this event's door. No
-- phone, email, pass or reason. Recruits only for those who may see them, as
-- on the door list before.
CREATE OR REPLACE FUNCTION public.door_list(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.events; v_recruits boolean;
BEGIN
  SELECT * INTO e FROM public.events x WHERE x.id = p_event_id;
  IF e.id IS NULL OR NOT public.is_active_org_member(e.org_id) THEN RAISE EXCEPTION 'We couldn''t find that event.' USING ERRCODE = 'P0002'; END IF;
  IF NOT public.can_work_event_door(p_event_id) THEN RAISE EXCEPTION 'Only people working the door can see this.' USING ERRCODE = '42501'; END IF;
  IF NOT public.party_door_on(e.org_id) THEN RAISE EXCEPTION 'The party door isn''t on for this chapter.' USING ERRCODE = 'P0001'; END IF;
  -- The same people event_door_save_check_in() lets check in a recruit.
  v_recruits := public.is_org_officer(e.org_id) OR public.has_permission(e.org_id, 'manage_recruitment');
  RETURN jsonb_build_object('event', e.title, 'keeps_list', public.has_event_permission(p_event_id, 'manage_guest_lists'), 'counts', public.door_counts(p_event_id), 'people', coalesce((
    SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'name', x.name, 'stands', x.stands, 'with', x.host) ORDER BY lower(x.name), x.id)
    FROM (
      SELECT 'member' AS kind, m.id, m.full_name AS name, CASE WHEN r.checked_in AND r.left_at IS NULL THEN 'inside' WHEN r.checked_in THEN 'left' ELSE 'new' END AS stands, NULL::text AS host
      FROM public.member_profiles m LEFT JOIN public.event_rsvps r ON r.event_id = e.id AND r.member_id = m.id
      WHERE m.org_id = e.org_id AND (m.membership_status IN ('active', 'new_member') OR r.checked_in)
      UNION ALL
      SELECT 'guest', g.id, g.guest_name, CASE g.status WHEN 'invited' THEN 'new' ELSE g.status END, (SELECT h.full_name FROM public.member_profiles h WHERE h.org_id = e.org_id AND h.user_id = g.host_user_id LIMIT 1)
      FROM public.event_guests g WHERE g.event_id = e.id AND g.status <> 'removed'
      UNION ALL
      SELECT 'rsvp', r.id, r.guest_name, CASE WHEN r.checked_in AND r.left_at IS NULL THEN 'inside' WHEN r.checked_in THEN 'left' ELSE 'new' END, NULL
      FROM public.event_rsvps r WHERE r.event_id = e.id AND r.member_id IS NULL AND r.guest_name IS NOT NULL
      UNION ALL
      SELECT 'recruit', i.id, l.full_name, CASE WHEN i.checked_in AND i.left_at IS NULL THEN 'inside' WHEN i.checked_in THEN 'left' ELSE 'new' END, NULL
      FROM public.event_pnm_invites i JOIN public.pnm_leads l ON l.id = i.pnm_id WHERE v_recruits AND i.event_id = e.id
    ) x), '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.door_list(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.door_list(uuid) TO authenticated;
