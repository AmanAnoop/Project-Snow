-- Recruit evaluations are for active members (migrations 299 and 300). Run with: supabase test db
-- People: 1 recruitment chair, 2 social chair, 3 suspended social chair, 4 removed social chair, 5 invited social chair,
-- 6 a general member who was an officer, 7 a general member, 8 another chapter's owner. 2 to 6 each wrote one evaluation.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p300-' || g || '@test.local' FROM generate_series(1, 8) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a300aaaa-0000-0000-0000-000000000000', 'Chapter 300', 'fraternity', 'A300ONE1', 'a300-one'),
  ('a300bbbb-0000-0000-0000-000000000000', 'Other 300', 'fraternity', 'A300TWO2', 'a300-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 8 THEN 'a300bbbb-0000-0000-0000-000000000000' ELSE 'a300aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a3000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'recruitment_chair', 'active'), (2, 'social_chair', 'active'), (3, 'social_chair', 'suspended'), (4, 'social_chair', 'removed'),
  (5, 'social_chair', 'pending_invite'), (6, 'general_member', 'active'), (7, 'general_member', 'active'), (8, 'owner', 'active')) AS p(n, role, status);
INSERT INTO pnm_leads (id, org_id, full_name) VALUES ('a3004000-0000-0000-0000-000000000001', 'a300aaaa-0000-0000-0000-000000000000', 'Recruit'),
  ('a3004000-0000-0000-0000-000000000002', 'a300aaaa-0000-0000-0000-000000000000', 'Another'), ('a3004000-0000-0000-0000-000000000009', 'a300bbbb-0000-0000-0000-000000000000', 'Elsewhere');
INSERT INTO pnm_evaluations (pnm_id, evaluator_id, comments)
SELECT 'a3004000-0000-0000-0000-000000000001', ('a3000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'By ' || n FROM generate_series(2, 6) n;

-- Runs s as person n (null is signed out) and puts everything back: how many rows, or 'refused'.
CREATE FUNCTION pg_temp.rows(n int, s text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n IS NULL THEN '{"role":"anon"}' ELSE json_build_object(
    'sub', 'a3000000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  BEGIN
    EXECUTE s;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = v_rows::text;
  EXCEPTION
    WHEN SQLSTATE 'P0099' THEN RETURN SQLERRM;
    WHEN insufficient_privilege THEN RETURN 'refused';
  END;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.rows(n, 'SELECT 1 FROM pnm_evaluations'), want, format('person %s reads %s', n, want))
FROM (VALUES (1, '5'), (2, '1'), (3, '0'), (4, '0'), (5, '0'), (6, '0'), (7, '0'), (8, '0')) AS v(n, want);
SELECT is(pg_temp.rows(n, $$UPDATE pnm_evaluations SET comments = 'Changed'$$), want, format('person %s changes %s', n, want))
FROM (VALUES (1, '5'), (2, '1'), (3, '0'), (4, '0'), (5, '0'), (6, '0'), (7, '0'), (8, '0')) AS v(n, want);
-- Moving their own evaluation to another recruit of the chapter, then to another chapter's.
SELECT is(pg_temp.rows(n, format($$UPDATE pnm_evaluations SET pnm_id = 'a3004000-0000-0000-0000-000000000002' WHERE evaluator_id = 'a3000000-0000-0000-0000-00000000000%s'$$, n)),
  want, format('person %s moves %s', n, want))
FROM (VALUES (2, '1'), (3, '0'), (4, '0'), (5, '0'), (6, '0')) AS v(n, want);
SELECT is(pg_temp.rows(n, format($$UPDATE pnm_evaluations SET pnm_id = 'a3004000-0000-0000-0000-000000000009' WHERE evaluator_id = 'a3000000-0000-0000-0000-00000000000%s'$$, n)),
  want, format('person %s moves it to another chapter: %s', n, want))
FROM (VALUES (2, 'refused'), (3, '0')) AS v(n, want);
SELECT is(pg_temp.rows(n, format($$INSERT INTO pnm_evaluations (pnm_id, evaluator_id) VALUES ('a3004000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-00000000000%s')$$, n)),
  want, format('person %s adds: %s', n, want))
FROM (VALUES (1, '1'), (2, '1'), (3, 'refused'), (4, 'refused'), (5, 'refused'), (6, 'refused'), (7, 'refused'), (8, 'refused')) AS v(n, want);
SELECT is(pg_temp.rows(n, 'DELETE FROM pnm_evaluations'), '0', format('person %s removes none, as before', n)) FROM generate_series(1, 8) n;

SET LOCAL ROLE anon;
SELECT is(pg_temp.rows(NULL, 'SELECT 1 FROM pnm_evaluations'), '0', 'a signed-out person reads none');
SELECT is(pg_temp.rows(NULL, $$INSERT INTO pnm_evaluations (pnm_id) VALUES ('a3004000-0000-0000-0000-000000000001')$$), 'refused', 'and adds none');
SELECT is(pg_temp.rows(NULL, $$SELECT public.is_active_in_recruit_chapter('a3004000-0000-0000-0000-000000000001')$$), 'refused', 'nor asks the check');

-- Once they are active again, their own evaluation is back.
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE org_members SET status = 'active' WHERE user_id = 'a3000000-0000-0000-0000-000000000003';
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.rows(3, 'SELECT 1 FROM pnm_evaluations'), '1', 'a reinstated officer reads their own again');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
