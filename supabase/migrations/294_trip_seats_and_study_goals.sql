-- 294: trip drivers, riders and study hour goals use the shared permissions.
--
--   greek_trip_drivers, greek_trip_riders   can_manage_org_travel(): manage_travel
--                                           or edit_roster, as for the trip itself
--   study_hours_goal_overrides              manage_study_hours
-- The seating and study hour screens already ask for these, from a role. In the
-- database a seat counts too, so someone with a study hours seat can also read
-- the goals they set. Otherwise who reads them is unchanged. Safe to run twice.
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('greek_trip_drivers', 'public.can_manage_org_travel(org_id)'),
    ('greek_trip_riders', 'public.can_manage_org_travel(org_id)'),
    ('study_hours_goal_overrides', 'public.has_permission(org_id, ''manage_study_hours'')')
  ) AS v(tbl, who) LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.tbl || '_insert', t.tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.tbl || '_update', t.tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.tbl || '_delete', t.tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', t.tbl || '_insert', t.tbl, t.who);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', t.tbl || '_update', t.tbl, t.who, t.who);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)', t.tbl || '_delete', t.tbl, t.who);
  END LOOP;
END;
$$;

DROP POLICY IF EXISTS study_hours_goal_overrides_select ON public.study_hours_goal_overrides;
CREATE POLICY study_hours_goal_overrides_select ON public.study_hours_goal_overrides FOR SELECT TO authenticated
  USING (public.is_org_officer(org_id)
    OR public.has_permission(org_id, 'manage_study_hours')
    OR EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = member_id AND m.user_id = (SELECT auth.uid())));
