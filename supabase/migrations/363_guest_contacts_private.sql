-- 363: a guest's phone and email are for the member who brings them and the
-- officers who keep the guest list (#232). Needs 358. Safe to run twice.
--
--   * Someone helping at the door, or with the list for one night, never gets them.
--   * A member sees the guests they bring, not another member's.
--   * The stored pass (a hash) is for the server only.
--
-- The columns themselves can't be read by signed-in people. The two groups
-- above ask event_guest_contacts().
DROP POLICY IF EXISTS event_guests_select ON public.event_guests;
CREATE POLICY event_guests_select ON public.event_guests FOR SELECT TO authenticated
  USING (
    public.has_event_permission(event_id, 'manage_guest_lists')
    OR (host_user_id = (SELECT auth.uid()) AND public.is_active_org_member(public.event_org_id(event_id)))
  );

REVOKE SELECT ON public.event_guests FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, event_id, added_by, guest_name, affiliation, checked_in, created_at, host_user_id, status, arrived_at, left_at, status_changed_at, status_changed_by)
  ON public.event_guests TO authenticated;

-- By role or seat, not a one-night grant: has_permission() leaves those out.
CREATE OR REPLACE FUNCTION public.event_guest_contacts(p_event_id uuid)
RETURNS TABLE (guest_id uuid, guest_phone text, guest_email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT g.id, g.guest_phone, g.guest_email
  FROM public.event_guests g JOIN public.events e ON e.id = g.event_id
  WHERE g.event_id = p_event_id
    AND public.is_active_org_member(e.org_id)
    AND (g.host_user_id = (SELECT auth.uid()) OR public.has_permission(e.org_id, 'manage_guest_lists'));
$$;
REVOKE ALL ON FUNCTION public.event_guest_contacts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_guest_contacts(uuid) TO authenticated, service_role;
