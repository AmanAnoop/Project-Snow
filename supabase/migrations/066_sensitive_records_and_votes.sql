-- 066: role-specific access to sensitive records, private ballots, private albums.
-- Idempotent. Needs 063.

CREATE OR REPLACE FUNCTION org_role_in(p_org_id UUID, p_roles TEXT[])
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM org_members
    WHERE org_id = p_org_id
      AND user_id = auth.uid()
      AND status NOT IN ('removed', 'pending_invite')
      AND role::text = ANY (p_roles)
  );
$$;
REVOKE ALL ON FUNCTION org_role_in(UUID, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION org_role_in(UUID, TEXT[]) TO authenticated, service_role;

-- ── Incident reports ─────────────────────────────────────────
-- Were readable and editable by every officer role (social chair, PR chair,
-- equipment manager). Now limited to the roles that hold the incident
-- permissions in lib/permissions.ts.
DROP POLICY IF EXISTS incident_reports_officer_only ON incident_reports;
DROP POLICY IF EXISTS incident_reports_member_insert ON incident_reports;
DROP POLICY IF EXISTS incident_reports_select ON incident_reports;
DROP POLICY IF EXISTS incident_reports_manage ON incident_reports;
DROP POLICY IF EXISTS incident_reports_delete ON incident_reports;

CREATE POLICY incident_reports_select ON incident_reports FOR SELECT
  USING (
    org_role_in(org_id, ARRAY['owner','president','vice_president','risk_manager','standards_chair','advisor','safety_officer','university_admin','campus_rec_admin'])
    OR (reported_by = auth.uid() AND is_org_member(org_id))
  );
CREATE POLICY incident_reports_member_insert ON incident_reports FOR INSERT
  WITH CHECK (
    is_org_member(org_id)
    AND (reported_by IS NULL OR reported_by = auth.uid())
    AND resolution IS NULL
  );
CREATE POLICY incident_reports_manage ON incident_reports FOR UPDATE
  USING (org_role_in(org_id, ARRAY['owner','president','vice_president','risk_manager','standards_chair','advisor','safety_officer']))
  WITH CHECK (org_role_in(org_id, ARRAY['owner','president','vice_president','risk_manager','standards_chair','advisor','safety_officer']));
CREATE POLICY incident_reports_delete ON incident_reports FOR DELETE
  USING (org_role_in(org_id, ARRAY['owner','president']));

-- ── Standards (discipline) cases ─────────────────────────────
-- The respondent of a case can never edit it, whatever their role.
DROP POLICY IF EXISTS standards_cases_officer_only ON standards_cases;
DROP POLICY IF EXISTS standards_cases_select ON standards_cases;
DROP POLICY IF EXISTS standards_cases_insert ON standards_cases;
DROP POLICY IF EXISTS standards_cases_update ON standards_cases;
DROP POLICY IF EXISTS standards_cases_delete ON standards_cases;

CREATE POLICY standards_cases_select ON standards_cases FOR SELECT
  USING (org_role_in(org_id, ARRAY['owner','president','vice_president','standards_chair','advisor','university_admin']));
CREATE POLICY standards_cases_insert ON standards_cases FOR INSERT
  WITH CHECK (org_role_in(org_id, ARRAY['owner','president','vice_president','standards_chair','advisor']));
CREATE POLICY standards_cases_update ON standards_cases FOR UPDATE
  USING (
    org_role_in(org_id, ARRAY['owner','president','vice_president','standards_chair','advisor'])
    AND NOT EXISTS (SELECT 1 FROM member_profiles mp WHERE mp.id = standards_cases.respondent_id AND mp.user_id = auth.uid())
  )
  WITH CHECK (org_role_in(org_id, ARRAY['owner','president','vice_president','standards_chair','advisor']));
CREATE POLICY standards_cases_delete ON standards_cases FOR DELETE
  USING (org_role_in(org_id, ARRAY['owner','president']));

-- ── Injuries ─────────────────────────────────────────────────
DROP POLICY IF EXISTS sports_injuries_officer_only ON sports_injuries;
DROP POLICY IF EXISTS sports_injuries_select ON sports_injuries;
DROP POLICY IF EXISTS sports_injuries_write ON sports_injuries;

CREATE POLICY sports_injuries_select ON sports_injuries FOR SELECT
  USING (
    org_role_in(org_id, ARRAY['owner','president','captain','co_captain','coach','safety_officer','advisor'])
    OR EXISTS (SELECT 1 FROM member_profiles mp WHERE mp.id = sports_injuries.member_id AND mp.user_id = auth.uid() AND is_org_member(mp.org_id))
  );
CREATE POLICY sports_injuries_write ON sports_injuries FOR ALL
  USING (org_role_in(org_id, ARRAY['owner','president','captain','coach','safety_officer']))
  WITH CHECK (org_role_in(org_id, ARRAY['owner','president','captain','coach','safety_officer']));

-- ── Governance votes ─────────────────────────────────────────
-- Any member could create or close a vote, and every ballot sat in one JSON
-- column that every member could read and overwrite. Members can no longer
-- read the ballots column or write the table; a ballot is cast through a
-- function that records only the caller's own choice.
DROP POLICY IF EXISTS governance_votes_org ON governance_votes;
DROP POLICY IF EXISTS governance_votes_member_update_ballot ON governance_votes;
DROP POLICY IF EXISTS governance_votes_select ON governance_votes;
DROP POLICY IF EXISTS governance_votes_officer_write ON governance_votes;

CREATE POLICY governance_votes_select ON governance_votes FOR SELECT
  USING (is_org_member(org_id));
CREATE POLICY governance_votes_officer_write ON governance_votes FOR ALL
  USING (org_role_in(org_id, ARRAY['owner','president','vice_president','secretary']))
  WITH CHECK (org_role_in(org_id, ARRAY['owner','president','vice_president','secretary']));

REVOKE SELECT, INSERT, UPDATE ON governance_votes FROM anon, authenticated;
GRANT SELECT (id, org_id, meeting_id, title, description, options, status, created_at, voter_group, deadline)
  ON governance_votes TO authenticated;
GRANT INSERT (org_id, meeting_id, title, description, options, status, voter_group, deadline)
  ON governance_votes TO authenticated;
GRANT UPDATE (title, description, options, status, voter_group, deadline)
  ON governance_votes TO authenticated;

CREATE OR REPLACE FUNCTION cast_governance_ballot(p_vote_id UUID, p_option TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v governance_votes%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM governance_votes WHERE id = p_vote_id FOR UPDATE;
  IF NOT FOUND OR NOT is_org_member(v.org_id) THEN
    RAISE EXCEPTION 'vote not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.status <> 'open' OR (v.deadline IS NOT NULL AND v.deadline < now()) THEN
    RAISE EXCEPTION 'voting is closed' USING ERRCODE = 'P0001';
  END IF;
  IF NOT (COALESCE(v.options, '[]'::jsonb) ? p_option) THEN
    RAISE EXCEPTION 'invalid option' USING ERRCODE = '22023';
  END IF;
  -- Merges one key, so two members voting at once cannot overwrite each other.
  UPDATE governance_votes
  SET votes = COALESCE(votes, '{}'::jsonb) || jsonb_build_object(auth.uid()::text, p_option)
  WHERE id = p_vote_id;
END;
$$;
REVOKE ALL ON FUNCTION cast_governance_ballot(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cast_governance_ballot(UUID, TEXT) TO authenticated, service_role;

-- ── Photo albums ─────────────────────────────────────────────
-- "Public" albums were readable by anyone on the internet, and albums were
-- public by default. Albums are chapter-only.
DROP POLICY IF EXISTS photo_albums_select ON photo_albums;
CREATE POLICY photo_albums_select ON photo_albums FOR SELECT
  USING (is_org_member(org_id));
