-- The last short role lists as permissions (migration 372). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();
INSERT INTO auth.users (id, email) VALUES ('a3720000-0000-0000-0000-000000000001', 'p372@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES ('a372aaaa-0000-0000-0000-000000000000', 'Chapter 372', 'fraternity', 'A372ONE1', 'a372-one', '{"reimbursement_exec_threshold": 100}');
INSERT INTO org_members (org_id, user_id, role, status) VALUES ('a372aaaa-0000-0000-0000-000000000000', 'a3720000-0000-0000-0000-000000000001', 'general_member', 'active');
CREATE FUNCTION pg_temp.become(p_role text, p_status text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE org_members SET role = p_role, status = p_status::member_status WHERE org_id = 'a372aaaa-0000-0000-0000-000000000000';
  PERFORM set_config('request.jwt.claims', '{"sub":"a3720000-0000-0000-0000-000000000001","role":"authenticated"}', true);
END;
$$;
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_org uuid := 'a372aaaa-0000-0000-0000-000000000000';
BEGIN
  PERFORM pg_temp.become(p_role, 'active');
  RETURN format('%s %s %s %s %s',
    org_role_in(v_org, ARRAY['owner', 'president', 'vice_president', 'treasurer', 'secretary', 'social_chair', 'recruitment_chair', 'risk_manager', 'philanthropy_chair', 'alumni_chair', 'nme_chair', 'standards_chair', 'pr_chair', 'advisor', 'captain', 'co_captain', 'coach', 'travel_coordinator', 'equipment_manager', 'safety_officer', 'tryout_coordinator']) = has_permission(v_org, 'post_to_feed'),
    org_role_in(v_org, ARRAY['owner', 'president', 'vice_president', 'treasurer', 'secretary', 'risk_manager', 'captain', 'coach']) = has_permission(v_org, 'record_waivers'),
    org_role_in(v_org, ARRAY['owner', 'president', 'advisor']) = has_permission(v_org, 'change_invite_code'),
    org_role_in(v_org, ARRAY['owner', 'president']) = has_permission(v_org, 'change_reimbursement_limit'),
    org_role_in(v_org, ARRAY['owner', 'president', 'vice_president', 'recruitment_chair', 'secretary']) = has_permission(v_org, 'edit_interests'));
END;
$$;
SELECT is(pg_temp.as_role(role), 't t t t t', role || ' has each one exactly when they were let in before') FROM (SELECT DISTINCT role FROM role_permissions) r;
CREATE FUNCTION pg_temp.held() RETURNS int LANGUAGE sql AS $$
  SELECT count(*)::int FROM unnest(ARRAY['post_to_feed', 'record_waivers', 'change_invite_code', 'change_reimbursement_limit', 'edit_interests']) k WHERE has_permission('a372aaaa-0000-0000-0000-000000000000', k) $$;
CREATE TEMP TABLE seen (status text, held int);
DO $$ DECLARE s text; BEGIN FOREACH s IN ARRAY ARRAY['active', 'suspended', 'removed', 'pending_invite'] LOOP
  PERFORM pg_temp.become('president', s); INSERT INTO seen SELECT s, pg_temp.held();
END LOOP; PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); INSERT INTO seen SELECT 'signed out', pg_temp.held(); PERFORM set_config('request.jwt.claims', '', true); END; $$;
SELECT is(held, CASE WHEN status = 'active' THEN 5 ELSE 0 END, 'a president who is ' || status) FROM seen;
SELECT is((SELECT count(*)::int FROM permissions WHERE key IN ('post_to_feed', 'record_waivers', 'change_invite_code', 'change_reimbursement_limit', 'edit_interests') AND NOT delegable), 5, 'none of them can be put on a seat');
SELECT * FROM finish();
ROLLBACK;
