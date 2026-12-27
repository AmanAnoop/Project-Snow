-- Recruitment records by permission (migration 299). Run with: supabase test db
-- Everyone keeps what they had: person 1 owner, 2 president, 3 vice president, 4 recruitment chair, 5 social chair,
-- 6 new member educator, 7 secretary, 8 treasurer, 9 advisor, 10 general member, 11 suspended vice president, 12 another chapter's owner.
-- New: 13 and 14 are general members with a seat, 13 to manage recruitment and 14 to view it.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2990000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p299-' || g || '@test.local' FROM generate_series(1, 14) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a299aaaa-0000-0000-0000-000000000000', 'Chapter 299', 'fraternity', 'A299ONE1', 'a299-one'),
  ('a299bbbb-0000-0000-0000-000000000000', 'Other 299', 'fraternity', 'A299TWO2', 'a299-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 12 THEN 'a299bbbb-0000-0000-0000-000000000000' ELSE 'a299aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2990000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'owner', 'active'), (2, 'president', 'active'), (3, 'vice_president', 'active'), (4, 'recruitment_chair', 'active'), (5, 'social_chair', 'active'), (6, 'nme_chair', 'active'), (7, 'secretary', 'active'),
  (8, 'treasurer', 'active'), (9, 'advisor', 'active'), (10, 'general_member', 'active'), (11, 'vice_president', 'suspended'), (12, 'owner', 'active'), (13, 'general_member', 'active'), (14, 'general_member', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a2992000-0000-0000-0000-000000000001', 'a299aaaa-0000-0000-0000-000000000000', 'Member one', 'one@p299.test'),
  ('a2992000-0000-0000-0000-000000000002', 'a299aaaa-0000-0000-0000-000000000000', 'Member two', 'two@p299.test');
INSERT INTO org_positions (id, org_id, key, title) VALUES
  ('a2993000-0000-0000-0000-000000000013', 'a299aaaa-0000-0000-0000-000000000000', 'p299_manage', 'Manage seat'),
  ('a2993000-0000-0000-0000-000000000014', 'a299aaaa-0000-0000-0000-000000000000', 'p299_view', 'View seat');
INSERT INTO position_permissions (position_id, permission) VALUES
  ('a2993000-0000-0000-0000-000000000013', 'manage_recruitment'), ('a2993000-0000-0000-0000-000000000014', 'view_recruitment');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES
  ('a299aaaa-0000-0000-0000-000000000000', 'a2993000-0000-0000-0000-000000000013', 'a2990000-0000-0000-0000-000000000013'),
  ('a299aaaa-0000-0000-0000-000000000000', 'a2993000-0000-0000-0000-000000000014', 'a2990000-0000-0000-0000-000000000014');
INSERT INTO pnm_leads (id, org_id, full_name) VALUES
  ('a2994000-0000-0000-0000-000000000001', 'a299aaaa-0000-0000-0000-000000000000', 'Recruit one'),
  ('a2994000-0000-0000-0000-000000000002', 'a299aaaa-0000-0000-0000-000000000000', 'Recruit two');
INSERT INTO events (id, org_id, title, type, starts_at) VALUES ('a2995000-0000-0000-0000-000000000001', 'a299aaaa-0000-0000-0000-000000000000', 'Open house', 'recruitment', now() + interval '5 days');
INSERT INTO event_pnm_invites (event_id, org_id, pnm_id) VALUES ('a2995000-0000-0000-0000-000000000001', 'a299aaaa-0000-0000-0000-000000000000', 'a2994000-0000-0000-0000-000000000001');
INSERT INTO pnm_texts (org_id, pnm_id, to_phone, body) VALUES ('a299aaaa-0000-0000-0000-000000000000', 'a2994000-0000-0000-0000-000000000001', '+15550100', 'Hi');
INSERT INTO pnm_relationships (pnm_id, member_id, relationship_type) VALUES ('a2994000-0000-0000-0000-000000000001', 'a2992000-0000-0000-0000-000000000001', 'friend');
INSERT INTO pnm_rush_matches (org_id, pnm_id, member_id, score) VALUES ('a299aaaa-0000-0000-0000-000000000000', 'a2994000-0000-0000-0000-000000000001', 'a2992000-0000-0000-0000-000000000001', 50);
INSERT INTO pnm_enrichment_logs (org_id, pnm_id) VALUES ('a299aaaa-0000-0000-0000-000000000000', 'a2994000-0000-0000-0000-000000000001');
-- Written by the social chair.
INSERT INTO pnm_evaluations (pnm_id, evaluator_id, comments) VALUES ('a2994000-0000-0000-0000-000000000001', 'a2990000-0000-0000-0000-000000000005', 'Good fit');

-- Runs s as person n (null is signed out) and puts everything back: 'yes' or 'no'.
CREATE FUNCTION pg_temp.can(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object(
    'sub', 'a2990000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  BEGIN
    EXECUTE s;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = CASE WHEN v_rows > 0 THEN 'yes' ELSE 'no' END;
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM;
    WHEN insufficient_privilege THEN RETURN 'no';
  END;
END;
$$;
CREATE TEMP TABLE rules (tbl text, ins text, col text, reads int[], adds int[], changes int[], removes int[]);
INSERT INTO rules VALUES
  ('pnm_leads', $i$INSERT INTO pnm_leads (org_id, full_name) VALUES ('a299aaaa-0000-0000-0000-000000000000', 'New')$i$, 'full_name',
    '{1,2,3,4,5,6,7,8,9,13,14}', '{1,2,3,4,5,6,7,8,9,13}', '{1,2,3,4,5,6,7,8,9,13}', '{1,2,3,4,5,6,7,8,9,13}'),
  ('pnm_texts', $i$INSERT INTO pnm_texts (org_id, pnm_id, to_phone, body) VALUES ('a299aaaa-0000-0000-0000-000000000000', 'a2994000-0000-0000-0000-000000000001', '+15550101', 'Yo')$i$, 'body',
    '{1,2,3,4,5,6,7,8,9,13}', '{1,2,3,4,5,6,7,8,9,13}', '{1,2,3,4,5,6,7,8,9,13}', '{1,2,3,4,5,6,7,8,9,13}'),
  ('event_pnm_invites', $i$INSERT INTO event_pnm_invites (event_id, org_id, pnm_id) VALUES ('a2995000-0000-0000-0000-000000000001', 'a299aaaa-0000-0000-0000-000000000000', 'a2994000-0000-0000-0000-000000000002')$i$, 'rsvp_status',
    '{1,2,3,4,5,6,7,8,9,13}', '{1,2,3,4,5,6,7,8,9,13}', '{1,2,3,4,5,6,7,8,9,13}', '{1,2,3,4,5,6,7,8,9,13}'),
  ('pnm_relationships', $i$INSERT INTO pnm_relationships (pnm_id, member_id, relationship_type) VALUES ('a2994000-0000-0000-0000-000000000001', 'a2992000-0000-0000-0000-000000000002', 'friend')$i$, 'relationship_type',
    '{1,2,3,4,5,6,7,8,9,13,14}', '{1,2,3,4,5,6,7,13}', '{1,2,3,4,5,6,7,13}', '{1,2,3,4,5,6,7,13}'),
  ('pnm_rush_matches', $i$INSERT INTO pnm_rush_matches (org_id, pnm_id, member_id, score) VALUES ('a299aaaa-0000-0000-0000-000000000000', 'a2994000-0000-0000-0000-000000000001', 'a2992000-0000-0000-0000-000000000002', 40)$i$, 'score',
    '{1,2,3,4,5,6,7,8,9,13,14}', '{1,2,3,4,5,6,13}', '{1,2,3,4,5,6,13}', '{1,2,3,4,5,6,13}'),
  ('pnm_enrichment_logs', $i$INSERT INTO pnm_enrichment_logs (org_id, pnm_id) VALUES ('a299aaaa-0000-0000-0000-000000000000', 'a2994000-0000-0000-0000-000000000001')$i$, 'source',
    '{1,2,3,4,5,6,7,8,9,13,14}', '{1,2,3,4,5,6,13}', '{}', '{}'),
  ('pnm_evaluations', $i$INSERT INTO pnm_evaluations (pnm_id, comments) VALUES ('a2994000-0000-0000-0000-000000000001', 'New')$i$, 'comments',
    '{1,2,4,5,13}', '{1,2,3,4,5,6,7,8,9,13}', '{1,2,4,5,13}', '{}');
GRANT SELECT ON rules TO authenticated, anon;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.can(n, format('SELECT 1 FROM %I', tbl)), CASE WHEN n = ANY (reads) THEN 'yes' ELSE 'no' END, format('%s: person %s reads', tbl, n)) FROM rules, generate_series(1, 14) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, ins), CASE WHEN n = ANY (adds) THEN 'yes' ELSE 'no' END, format('%s: person %s adds', tbl, n)) FROM rules, generate_series(1, 14) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('UPDATE %I SET %I = %I', tbl, col, col)), CASE WHEN n = ANY (changes) THEN 'yes' ELSE 'no' END, format('%s: person %s changes', tbl, n)) FROM rules, generate_series(1, 14) n ORDER BY tbl, n;
SELECT is(pg_temp.can(n, format('DELETE FROM %I', tbl)), CASE WHEN n = ANY (removes) THEN 'yes' ELSE 'no' END, format('%s: person %s removes', tbl, n)) FROM rules, generate_series(1, 14) n ORDER BY tbl, n;
SELECT is(pg_temp.can(3, $$INSERT INTO pnm_evaluations (pnm_id, evaluator_id) VALUES ('a2994000-0000-0000-0000-000000000001', 'a2990000-0000-0000-0000-000000000005')$$), 'no', 'nobody evaluates in someone else''s name');
SELECT is(pg_temp.can(1, $$UPDATE pnm_leads SET org_id = 'a299bbbb-0000-0000-0000-000000000000'$$), 'no', 'a recruit can''t be moved to another chapter');
SET LOCAL ROLE anon;
SELECT is(pg_temp.can(NULL, ins), 'no', tbl || ': a signed-out person cannot add') FROM rules;
SELECT is(pg_temp.can(NULL, format('SELECT 1 FROM %I', tbl)), 'no', tbl || ': or read') FROM rules;

-- ── Every role, so none is missed ────────────────────────────
-- Person 10 takes each role in turn.
RESET ROLE;
CREATE FUNCTION pg_temp.as_role(p_role text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE org_members SET role = p_role WHERE org_id = 'a299aaaa-0000-0000-0000-000000000000' AND user_id = 'a2990000-0000-0000-0000-000000000010';
  PERFORM set_config('request.jwt.claims', '{"sub":"a2990000-0000-0000-0000-000000000010","role":"authenticated"}', true);
  RETURN format('officer %s, records %s', is_org_officer('a299aaaa-0000-0000-0000-000000000000'), has_permission('a299aaaa-0000-0000-0000-000000000000', 'edit_recruits'));
END;
$$;
SELECT matches(pg_temp.as_role(role), '^officer (t|f), records \1$', role || ' opens recruit records exactly when they did before') FROM (SELECT DISTINCT role FROM role_permissions) r;
SELECT set_config('request.jwt.claims', '{}', true);
SELECT is((SELECT string_agg(role, ' ' ORDER BY role) FROM role_permissions WHERE permission = 'edit_recruit_connections'),
  'nme_chair owner president recruitment_chair secretary social_chair vice_president', 'connections: the same seven roles');
SELECT is((SELECT string_agg(role, ' ' ORDER BY role) FROM role_permissions WHERE permission = 'edit_recruit_matches'),
  'nme_chair owner president recruitment_chair social_chair vice_president', 'matches: the same six roles');
SELECT is((SELECT string_agg(role, ' ' ORDER BY role) FROM role_permissions WHERE permission = 'manage_recruitment'),
  'owner president recruitment_chair', 'managing recruitment is granted to nobody new');
SELECT is((SELECT count(*) FROM permissions WHERE key LIKE 'edit_recruit%' AND delegable), 0::bigint, 'the three new permissions can''t be put on a seat');

SELECT * FROM finish();
ROLLBACK;
