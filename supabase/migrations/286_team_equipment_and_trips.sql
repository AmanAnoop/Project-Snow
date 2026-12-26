-- 286: team equipment and team trips use the shared permissions.
--
--   sports_equipment, sports_equipment_assignments   manage_equipment
--   sports_travel_trips   adding one: can_manage_org_travel(), so a coach or
--                         secretary (edit_roster) can still start a trip.
--                         Changing or removing one: manage_travel
--   sports_travel_roster, sports_trip_costs          manage_travel
-- The trip routes ask for the same permission, from a role or a seat. Every
-- member still reads these tables. Safe to run twice.
DO $$
DECLARE
  pol record;
  t record;
BEGIN
  -- Migrations 077 and 084 may have renamed, split or merged these.
  FOR pol IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND permissive = 'PERMISSIVE'
      AND tablename IN ('sports_equipment', 'sports_equipment_assignments', 'sports_travel_trips', 'sports_travel_roster', 'sports_trip_costs')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;

  FOR t IN SELECT * FROM (VALUES
    ('sports_equipment', 'public.is_org_member(org_id)', 'public.has_permission(org_id, ''manage_equipment'')', NULL),
    ('sports_equipment_assignments',
      'EXISTS (SELECT 1 FROM public.sports_equipment e WHERE e.id = equipment_id AND public.is_org_member(e.org_id))',
      'EXISTS (SELECT 1 FROM public.sports_equipment e WHERE e.id = equipment_id AND public.has_permission(e.org_id, ''manage_equipment''))', NULL),
    ('sports_travel_trips', 'public.is_org_member(org_id)', 'public.has_permission(org_id, ''manage_travel'')', 'public.can_manage_org_travel(org_id)'),
    ('sports_travel_roster',
      'EXISTS (SELECT 1 FROM public.sports_travel_trips t WHERE t.id = trip_id AND public.is_org_member(t.org_id))',
      'EXISTS (SELECT 1 FROM public.sports_travel_trips t WHERE t.id = trip_id AND public.has_permission(t.org_id, ''manage_travel''))', NULL),
    ('sports_trip_costs',
      'EXISTS (SELECT 1 FROM public.sports_travel_trips t WHERE t.id = trip_id AND public.is_org_member(t.org_id))',
      'EXISTS (SELECT 1 FROM public.sports_travel_trips t WHERE t.id = trip_id AND public.has_permission(t.org_id, ''manage_travel''))', NULL)
  ) AS v(tbl, who_reads, who_writes, who_adds) LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (%s)', t.tbl || '_select', t.tbl, t.who_reads);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', t.tbl || '_insert', t.tbl, coalesce(t.who_adds, t.who_writes));
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', t.tbl || '_update', t.tbl, t.who_writes, t.who_writes);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)', t.tbl || '_delete', t.tbl, t.who_writes);
  END LOOP;
END;
$$;
