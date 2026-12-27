-- The recruitment rules ask once per query (migration 316). Run with: supabase test db
-- Who may do what is tested in ajay_1_recruitment_permissions and ajay_1_recruit_evaluations_active, which run with this migration in place.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();
SELECT is((SELECT string_agg(DISTINCT tablename, ', ') FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'has_permission\('
  AND tablename IN ('pnm_leads', 'pnm_texts', 'event_pnm_invites', 'pnm_relationships', 'pnm_rush_matches', 'pnm_enrichment_logs', 'pnm_evaluations')), NULL, 'no recruitment rule asks for every row');
SELECT is((SELECT count(DISTINCT tablename) FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'my_orgs_with\('
  AND tablename IN ('pnm_leads', 'pnm_texts', 'event_pnm_invites', 'pnm_relationships', 'pnm_rush_matches', 'pnm_enrichment_logs', 'pnm_evaluations')), 7::bigint, 'and all seven tables ask once');

INSERT INTO auth.users (id, email) VALUES ('a3140000-0000-0000-0000-000000000001', 'p314@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES ('a314aaaa-0000-0000-0000-000000000000', 'Chapter 314', 'fraternity', 'A314ONE1', 'a314-one');
INSERT INTO org_members (org_id, user_id, role, status) VALUES ('a314aaaa-0000-0000-0000-000000000000', 'a3140000-0000-0000-0000-000000000001', 'recruitment_chair', 'active');
INSERT INTO pnm_leads (org_id, full_name) SELECT 'a314aaaa-0000-0000-0000-000000000000', 'Recruit ' || g FROM generate_series(1, 500) g;
CREATE FUNCTION pg_temp.time_recruits() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_start timestamptz := clock_timestamp(); v_rows int;
BEGIN
  EXECUTE 'SELECT count(full_name) FROM pnm_leads' INTO v_rows;
  RETURN format('A recruitment chair reads %s recruits: %s ms', v_rows, round(extract(epoch FROM clock_timestamp() - v_start) * 1000));
END;
$$;
SELECT set_config('request.jwt.claims', '{"sub":"a3140000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM pnm_leads), 500::bigint, 'the chair sees every recruit');
SELECT diag(pg_temp.time_recruits());
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
