-- 284: new member education, big/little, alumni and club goals use the shared
-- permissions their screens already ask for, from a role or a seat.
--
--   nme_modules          manage_nme, edit_roster, or manage_org_settings (which
--                        may add the starter modules today)
--   nme_progress         your own, or manage_nme or edit_roster
--   big_little_matches   edit_roster, manage_recruitment or manage_nme
--   alumni_profiles      manage_alumni or edit_roster
--   alumni_campaigns     manage_alumni
--   club_service_goals   edit_roster
-- Whoever manages big/little matches also sees the ones not revealed yet, a
-- seat included. Members see revealed ones only. Otherwise who reads these
-- tables is unchanged. Safe to run twice.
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
      AND tablename IN ('nme_modules', 'nme_progress', 'big_little_matches', 'alumni_profiles', 'alumni_campaigns', 'club_service_goals')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;

  -- table, who adds and changes, who removes
  FOR t IN SELECT * FROM (VALUES
    ('nme_modules',
      $w$public.has_permission(org_id, 'manage_nme') OR public.has_permission(org_id, 'edit_roster') OR public.has_permission(org_id, 'manage_org_settings')$w$,
      $d$public.has_permission(org_id, 'manage_nme') OR public.has_permission(org_id, 'edit_roster') OR public.has_permission(org_id, 'manage_org_settings')$d$),
    ('nme_progress',
      $w$public.has_permission(org_id, 'manage_nme') OR public.has_permission(org_id, 'edit_roster') OR (public.is_org_member(org_id) AND public.is_own_member_profile(member_id, org_id))$w$,
      $d$public.has_permission(org_id, 'manage_nme') OR public.has_permission(org_id, 'edit_roster')$d$),
    ('big_little_matches',
      $w$public.has_permission(org_id, 'edit_roster') OR public.has_permission(org_id, 'manage_recruitment') OR public.has_permission(org_id, 'manage_nme')$w$,
      $d$public.has_permission(org_id, 'edit_roster') OR public.has_permission(org_id, 'manage_recruitment') OR public.has_permission(org_id, 'manage_nme')$d$),
    ('alumni_profiles',
      $w$public.has_permission(org_id, 'manage_alumni') OR public.has_permission(org_id, 'edit_roster')$w$,
      $d$public.has_permission(org_id, 'manage_alumni') OR public.has_permission(org_id, 'edit_roster')$d$),
    ('alumni_campaigns',
      $w$public.has_permission(org_id, 'manage_alumni')$w$,
      $d$public.has_permission(org_id, 'manage_alumni')$d$),
    ('club_service_goals',
      $w$public.has_permission(org_id, 'edit_roster')$w$,
      $d$public.has_permission(org_id, 'edit_roster')$d$)
  ) AS v(tbl, writes, removes) LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', t.tbl || '_insert', t.tbl, t.writes);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', t.tbl || '_update', t.tbl, t.writes, t.writes);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)', t.tbl || '_delete', t.tbl, t.removes);
  END LOOP;
END;
$$;

DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'big_little_matches' AND permissive = 'PERMISSIVE' AND cmd = 'SELECT'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.big_little_matches', pol.policyname);
  END LOOP;
END;
$$;
CREATE POLICY big_little_matches_select ON public.big_little_matches FOR SELECT TO authenticated
  USING (public.is_org_officer(org_id)
    OR public.has_permission(org_id, 'edit_roster')
    OR public.has_permission(org_id, 'manage_recruitment')
    OR public.has_permission(org_id, 'manage_nme')
    OR (public.is_org_member(org_id) AND status = 'revealed'));
