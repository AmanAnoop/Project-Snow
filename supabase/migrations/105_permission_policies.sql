-- Shared checks for the access mismatches in the permission assignment.
DROP POLICY IF EXISTS organizations_settings_update ON public.organizations;
DROP POLICY IF EXISTS organizations_officer_update ON public.organizations;
CREATE POLICY organizations_settings_update ON public.organizations FOR UPDATE TO authenticated
  USING (public.has_permission(id, 'manage_org_settings'))
  WITH CHECK (public.has_permission(id, 'manage_org_settings'));

DROP POLICY IF EXISTS sports_tryouts_officer_only ON public.sports_tryouts;
DROP POLICY IF EXISTS sports_tryouts_permission ON public.sports_tryouts;
CREATE POLICY sports_tryouts_permission ON public.sports_tryouts FOR ALL TO authenticated
  USING (public.has_permission(org_id, 'manage_tryouts'))
  WITH CHECK (public.has_permission(org_id, 'manage_tryouts'));

-- Preserve legacy officer room writes. The additional access covers rooms,
-- without affecting assignments, rent charges, or any finance policy.
DROP POLICY IF EXISTS housing_rooms_seat_access ON public.housing_rooms;
DROP POLICY IF EXISTS housing_rooms_seat_insert ON public.housing_rooms;
CREATE POLICY housing_rooms_seat_insert ON public.housing_rooms FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_housing'));
DROP POLICY IF EXISTS housing_rooms_seat_update ON public.housing_rooms;
CREATE POLICY housing_rooms_seat_update ON public.housing_rooms FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_housing'))
  WITH CHECK (public.has_permission(org_id, 'manage_housing'));

-- Migrate non-sensitive officer rules whose original grants were carried
-- into the catalog. Existing member and public reads remain in place.
DO $$
DECLARE
  target record;
  policy record;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('philanthropy_campaigns', 'manage_philanthropy'),
    ('social_calendar', 'manage_social'),
    ('social_assets', 'manage_social'),
    ('announcements', 'send_announcements'),
    ('interchapter_ideas', 'manage_interchapter'),
    ('forms', 'manage_forms'),
    ('study_hours', 'manage_study_hours'),
    ('point_opportunities', 'manage_points'),
    ('point_requests', 'manage_points'),
    ('tasks', 'manage_tasks')
  ) AS t(tbl, permission) LOOP
    FOR policy IN SELECT policyname, qual, with_check
      FROM pg_policies WHERE schemaname = 'public' AND tablename = target.tbl
      AND (qual LIKE '%is_org_officer(org_id)%' OR with_check LIKE '%is_org_officer(org_id)%')
    LOOP
      EXECUTE format('ALTER POLICY %I ON public.%I%s%s', policy.policyname, target.tbl,
        CASE WHEN policy.qual IS NULL THEN '' ELSE format(' USING (%s)',
          replace(policy.qual, 'is_org_officer(org_id)', format('has_permission(org_id, %L)', target.permission))) END,
        CASE WHEN policy.with_check IS NULL THEN '' ELSE format(' WITH CHECK (%s)',
          replace(policy.with_check, 'is_org_officer(org_id)', format('has_permission(org_id, %L)', target.permission))) END);
    END LOOP;
  END LOOP;
END;
$$;

-- These features already admit legacy officer writes. Admit their designated
-- seat holders too, while retaining event and module checks in existing triggers.
DROP POLICY IF EXISTS events_seat_access ON public.events;
CREATE POLICY events_seat_access ON public.events FOR ALL TO authenticated
  USING (public.has_permission(org_id, 'manage_events'))
  WITH CHECK (public.has_permission(org_id, 'manage_events'));

DROP POLICY IF EXISTS alumni_campaigns_seat_access ON public.alumni_campaigns;
CREATE POLICY alumni_campaigns_seat_access ON public.alumni_campaigns FOR ALL TO authenticated
  USING (public.has_permission(org_id, 'manage_alumni'))
  WITH CHECK (public.has_permission(org_id, 'manage_alumni'));

DROP POLICY IF EXISTS nme_module_seat_access ON public.nme_modules;
CREATE POLICY nme_module_seat_access ON public.nme_modules FOR ALL TO authenticated
  USING (public.has_permission(org_id, 'manage_nme'))
  WITH CHECK (public.has_permission(org_id, 'manage_nme'));

-- The original column grants still hide ballots from everybody.
DROP POLICY IF EXISTS governance_vote_seat_insert ON public.governance_votes;
CREATE POLICY governance_vote_seat_insert ON public.governance_votes FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_governance'));
DROP POLICY IF EXISTS governance_vote_seat_update ON public.governance_votes;
CREATE POLICY governance_vote_seat_update ON public.governance_votes FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_governance'))
  WITH CHECK (public.has_permission(org_id, 'manage_governance'));

DROP POLICY IF EXISTS standards_seat_read ON public.standards_cases;
CREATE POLICY standards_seat_read ON public.standards_cases FOR SELECT TO authenticated
  USING (public.has_permission(org_id, 'view_standards'));
