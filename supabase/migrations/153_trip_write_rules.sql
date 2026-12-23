-- 153: members can read chapter trips; only people who manage travel can
-- change them (Agent 08). Additive and safe to run twice.
--
-- Before: greek_travel_trips and greek_trip_templates had one rule for
-- everything ("is a member"), so any member could edit or delete any trip or
-- template, and the same was true of a trip's itinerary, budget lines,
-- checklist and documents.
--
-- Who manages travel is the same list the trip page and the server routes use
-- today (lib/travel-access.ts canManageTrip: the manage_travel or edit_roster
-- permission). When the shared permission system lands (foundation-ready.md),
-- can_manage_org_travel() is the one place to switch to has_permission.
--
-- Not changed: trip RSVPs (members answer for themselves), drivers and riders
-- (already officers only).
--
-- Roles that lose write access: general_member, alumni, parent, player, and any
-- officer without manage_travel or edit_roster (treasurer, social chair,
-- recruitment chair, risk manager, philanthropy chair, alumni chair, new member
-- chair, standards chair, PR chair, advisor, university and campus admins,
-- equipment manager, safety officer, tryout coordinator). Nobody loses read
-- access.

CREATE OR REPLACE FUNCTION public.can_manage_org_travel(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = p_org_id
      AND om.user_id = (SELECT auth.uid())
      AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
      AND om.role::text IN (
        'owner', 'president', 'vice_president', 'secretary',
        'captain', 'co_captain', 'coach', 'travel_coordinator'
      )
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_org_travel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_org_travel(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_manage_trip(p_trip_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.greek_travel_trips t
    WHERE t.id = p_trip_id AND public.can_manage_org_travel(t.org_id)
  );
$$;
REVOKE ALL ON FUNCTION public.can_manage_trip(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_trip(uuid) TO authenticated, service_role;

-- ── Trips ────────────────────────────────────────────────────
DROP POLICY IF EXISTS greek_travel_trips_org ON public.greek_travel_trips;
DROP POLICY IF EXISTS greek_travel_trips_select ON public.greek_travel_trips;
DROP POLICY IF EXISTS greek_travel_trips_insert ON public.greek_travel_trips;
DROP POLICY IF EXISTS greek_travel_trips_update ON public.greek_travel_trips;
DROP POLICY IF EXISTS greek_travel_trips_delete ON public.greek_travel_trips;
CREATE POLICY greek_travel_trips_select ON public.greek_travel_trips FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
CREATE POLICY greek_travel_trips_insert ON public.greek_travel_trips FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_org_travel(org_id));
CREATE POLICY greek_travel_trips_update ON public.greek_travel_trips FOR UPDATE TO authenticated
  USING (public.can_manage_org_travel(org_id))
  WITH CHECK (public.can_manage_org_travel(org_id));
CREATE POLICY greek_travel_trips_delete ON public.greek_travel_trips FOR DELETE TO authenticated
  USING (public.can_manage_org_travel(org_id));

-- ── Trip templates ───────────────────────────────────────────
DROP POLICY IF EXISTS greek_trip_templates_org ON public.greek_trip_templates;
DROP POLICY IF EXISTS greek_trip_templates_select ON public.greek_trip_templates;
DROP POLICY IF EXISTS greek_trip_templates_insert ON public.greek_trip_templates;
DROP POLICY IF EXISTS greek_trip_templates_update ON public.greek_trip_templates;
DROP POLICY IF EXISTS greek_trip_templates_delete ON public.greek_trip_templates;
CREATE POLICY greek_trip_templates_select ON public.greek_trip_templates FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
CREATE POLICY greek_trip_templates_insert ON public.greek_trip_templates FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_org_travel(org_id));
CREATE POLICY greek_trip_templates_update ON public.greek_trip_templates FOR UPDATE TO authenticated
  USING (public.can_manage_org_travel(org_id))
  WITH CHECK (public.can_manage_org_travel(org_id));
CREATE POLICY greek_trip_templates_delete ON public.greek_trip_templates FOR DELETE TO authenticated
  USING (public.can_manage_org_travel(org_id));

-- ── A trip's own content: itinerary, budget, checklist, documents ──
DO $$
DECLARE
  v_table text;
  v_old text;
BEGIN
  FOR v_table, v_old IN VALUES
    ('greek_trip_itinerary_legs', 'greek_trip_legs_org'),
    ('greek_trip_budget_items', 'greek_trip_budget_org'),
    ('greek_trip_checklist_items', 'greek_trip_checklist_org'),
    ('greek_trip_documents', 'greek_trip_documents_org')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_old, v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_select', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_insert', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_update', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_table || '_delete', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.greek_travel_trips t WHERE t.id = trip_id AND public.is_org_member(t.org_id)))',
      v_table || '_select', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.can_manage_trip(trip_id))',
      v_table || '_insert', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.can_manage_trip(trip_id)) WITH CHECK (public.can_manage_trip(trip_id))',
      v_table || '_update', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.can_manage_trip(trip_id))',
      v_table || '_delete', v_table);
  END LOOP;
END;
$$;
