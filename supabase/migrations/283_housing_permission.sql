-- 283: rooms, room assignments and house contacts need manage_housing.
--
-- The assignment and contact screens already ask for it. A person has it
-- through their role or a seat, such as House Manager. Every member still reads
-- these tables. Maintenance requests are unchanged: any officer updates them,
-- which is what that screen allows. Safe to run twice.
DO $$
DECLARE
  pol record;
  t record;
BEGIN
  -- Migrations 077 and 084 may have renamed, split or merged these. Read
  -- rules are left alone.
  FOR pol IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
      AND tablename IN ('housing_rooms', 'housing_assignments', 'housing_contacts')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;

  -- table, who adds and changes, who removes
  FOR t IN SELECT * FROM (VALUES
    ('housing_rooms',
      $w$public.has_permission(org_id, 'manage_housing')$w$,
      $d$public.has_permission(org_id, 'manage_housing')$d$),
    ('housing_assignments',
      $w$EXISTS (SELECT 1 FROM public.housing_rooms r WHERE r.id = room_id AND public.has_permission(r.org_id, 'manage_housing'))$w$,
      $d$EXISTS (SELECT 1 FROM public.housing_rooms r WHERE r.id = room_id AND public.has_permission(r.org_id, 'manage_housing'))$d$),
    ('housing_contacts',
      $w$public.has_permission(org_id, 'manage_housing')$w$,
      $d$public.has_permission(org_id, 'manage_housing')$d$)
  ) AS v(tbl, writes, removes) LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', t.tbl || '_insert', t.tbl, t.writes);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', t.tbl || '_update', t.tbl, t.writes, t.writes);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)', t.tbl || '_delete', t.tbl, t.removes);
  END LOOP;
END;
$$;
