-- A short-lived grant is scoped to one event and one staff capability.
CREATE TABLE IF NOT EXISTS public.event_access_grants (
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  permission text NOT NULL REFERENCES public.permissions(key)
    CHECK (permission IN ('scan_tickets', 'manage_guest_lists', 'manage_incidents')),
  granted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (event_id, user_id, permission)
);

ALTER TABLE public.event_access_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_access_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.event_access_grants TO authenticated;
DROP POLICY IF EXISTS event_access_grants_read ON public.event_access_grants;
CREATE POLICY event_access_grants_read ON public.event_access_grants FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.events e JOIN public.org_members m ON m.org_id = e.org_id
    WHERE e.id = event_id AND e.org_id = event_access_grants.org_id AND m.user_id = (SELECT auth.uid())
      AND public.is_seat_eligible_status(m.status::text)
      AND (event_access_grants.user_id = m.user_id OR m.role IN ('owner', 'president'))
  ));

CREATE OR REPLACE FUNCTION public.has_event_permission(p_event_id uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = p_event_id
      AND p_permission IN ('scan_tickets', 'manage_guest_lists', 'manage_incidents') AND (
      public.has_permission(e.org_id, p_permission)
      OR EXISTS (
        SELECT 1 FROM public.event_access_grants g
        JOIN public.org_members m ON m.org_id = e.org_id AND m.user_id = g.user_id
        WHERE g.event_id = e.id AND g.org_id = e.org_id AND g.user_id = (SELECT auth.uid())
          AND g.permission = p_permission AND g.revoked_at IS NULL
          AND public.is_seat_eligible_status(m.status::text)
          AND public.membership_has_live_support_access(m.id)
          AND now() < least(g.expires_at, coalesce(e.ends_at, e.starts_at) + interval '6 hours')
      )
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.set_event_access(
  p_event_id uuid, p_user_id uuid, p_permission text, p_granted boolean
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_event public.events;
  v_role text;
  v_actor uuid := auth.uid();
  v_expiry timestamptz;
BEGIN
  SELECT e.* INTO v_event FROM public.events e
  WHERE e.id = p_event_id AND public.position_manager_role(e.org_id) IN ('owner', 'president');
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found.' USING ERRCODE = 'P0002'; END IF;
  PERFORM 1 FROM public.organizations WHERE id = v_event.org_id FOR UPDATE;
  PERFORM 1 FROM public.org_members WHERE org_id = v_event.org_id AND user_id = v_actor FOR UPDATE;
  v_role := public.position_manager_role(v_event.org_id);
  IF v_role IS NULL OR v_role NOT IN ('owner', 'president') OR v_actor = p_user_id
     OR NOT public.has_permission(v_event.org_id, p_permission) THEN
    RAISE EXCEPTION 'You cannot give this event access.' USING ERRCODE = '42501';
  END IF;
  IF p_permission NOT IN ('scan_tickets', 'manage_guest_lists', 'manage_incidents') OR p_granted IS NULL THEN
    RAISE EXCEPTION 'Choose an event staff permission.' USING ERRCODE = '22023';
  END IF;
  IF p_granted THEN
    PERFORM 1 FROM public.org_members m WHERE m.org_id = v_event.org_id AND m.user_id = p_user_id
      AND public.is_seat_eligible_status(m.status::text)
      AND public.membership_has_live_support_access(m.id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose a member who has joined and is active.' USING ERRCODE = '22023'; END IF;
    v_expiry := coalesce(v_event.ends_at, v_event.starts_at) + interval '6 hours';
    IF v_expiry <= now() THEN RAISE EXCEPTION 'Access for this event has ended.' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.event_access_grants (event_id, org_id, user_id, permission, granted_by, expires_at)
    VALUES (p_event_id, v_event.org_id, p_user_id, p_permission, v_actor, v_expiry)
    ON CONFLICT (event_id, user_id, permission) DO UPDATE
      SET org_id = v_event.org_id, granted_by = v_actor, expires_at = v_expiry, revoked_at = NULL;
  ELSE
    UPDATE public.event_access_grants SET revoked_at = now()
    WHERE event_id = p_event_id AND org_id = v_event.org_id AND user_id = p_user_id AND permission = p_permission AND revoked_at IS NULL;
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  INSERT INTO public.activity_events (org_id, actor_id, entity_type, entity_id, action, summary, metadata)
  VALUES (v_event.org_id, v_actor, 'event', p_event_id,
    CASE WHEN p_granted THEN 'access_granted' ELSE 'access_ended' END,
    CASE WHEN p_granted THEN 'gave event staff access' ELSE 'ended event staff access' END,
    jsonb_build_object('user_id', p_user_id, 'permission', p_permission, 'expires_at', v_expiry));
END;
$$;

REVOKE ALL ON FUNCTION public.has_event_permission(uuid, text), public.set_event_access(uuid, uuid, text, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_event_permission(uuid, text), public.set_event_access(uuid, uuid, text, boolean)
  TO authenticated;
