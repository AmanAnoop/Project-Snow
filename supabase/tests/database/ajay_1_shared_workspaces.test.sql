-- Shared workspaces belong to the two chapters' event officers (migration 233).
-- Run with: supabase test db
-- Chapter A proposes, chapter B is asked, chapter C is neither.
-- People: 1 A social chair, 2 B social chair, 3 A member, 4 A treasurer,
-- 5 A suspended social chair, 6 C owner, 7 B former member.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2330000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p233-' || g || '@test.local' FROM generate_series(1, 7) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a233aaaa-0000-0000-0000-000000000000', 'Chapter A', 'fraternity', 'A233AAA1', 'a233-a'),
  ('a233bbbb-0000-0000-0000-000000000000', 'Chapter B', 'sorority', 'A233BBB2', 'a233-b'),
  ('a233cccc-0000-0000-0000-000000000000', 'Chapter C', 'fraternity', 'A233CCC3', 'a233-c');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a233aaaa-0000-0000-0000-000000000000', 'a2330000-0000-0000-0000-000000000001', 'social_chair', 'active'),
  ('a233bbbb-0000-0000-0000-000000000000', 'a2330000-0000-0000-0000-000000000002', 'social_chair', 'active'),
  ('a233aaaa-0000-0000-0000-000000000000', 'a2330000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a233aaaa-0000-0000-0000-000000000000', 'a2330000-0000-0000-0000-000000000004', 'treasurer', 'active'),
  ('a233aaaa-0000-0000-0000-000000000000', 'a2330000-0000-0000-0000-000000000005', 'social_chair', 'suspended'),
  ('a233cccc-0000-0000-0000-000000000000', 'a2330000-0000-0000-0000-000000000006', 'owner', 'active'),
  ('a233bbbb-0000-0000-0000-000000000000', 'a2330000-0000-0000-0000-000000000007', 'general_member', 'removed');

CREATE FUNCTION pg_temp.act_as(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a2330000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
$$;

-- ── The proposal ─────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(1);
SELECT lives_ok($$INSERT INTO interchapter_proposals (id, proposing_org_id, target_org_id, event_name, status) VALUES
  ('a2331000-0000-0000-0000-000000000001', 'a233aaaa-0000-0000-0000-000000000000', 'a233bbbb-0000-0000-0000-000000000000', 'Joint mixer', 'accepted')$$, 'A proposes an event to B');
SELECT is((SELECT status FROM interchapter_proposals), 'pending', 'which waits for B, whatever was sent');
SELECT throws_ok($$INSERT INTO interchapter_workspaces (proposal_id, org_ids, title) VALUES ('a2331000-0000-0000-0000-000000000001',
  ARRAY['a233aaaa-0000-0000-0000-000000000000', 'a233bbbb-0000-0000-0000-000000000000']::uuid[], 'Early')$$, '42501', NULL, 'no workspace before B says yes');
SELECT throws_ok($$UPDATE interchapter_proposals SET status = 'accepted'$$, '42501', 'The other chapter has to answer this proposal.', 'A cannot answer for B');
SELECT throws_ok($$UPDATE interchapter_proposals SET status = 'counter_proposed'$$, '42501', NULL, 'in either way');
SELECT throws_ok($$UPDATE interchapter_proposals SET target_org_id = 'a233cccc-0000-0000-0000-000000000000'$$, '42501', NULL, 'or point it at another chapter');
SELECT pg_temp.act_as(2);
SELECT lives_ok($$UPDATE interchapter_proposals SET status = 'counter_proposed'$$, 'B suggests changes');
SELECT throws_ok($$UPDATE interchapter_proposals SET status = 'accepted'$$, '42501', NULL, 'which A answers');
SELECT pg_temp.act_as(1);
SELECT lives_ok($$UPDATE interchapter_proposals SET status = 'accepted'$$, 'and A accepts');

-- ── Creating the workspace ───────────────────────────────────
SELECT throws_ok($$INSERT INTO interchapter_workspaces (proposal_id, org_ids, title) VALUES ('a2331000-0000-0000-0000-000000000001',
  ARRAY['a233aaaa-0000-0000-0000-000000000000', 'a233cccc-0000-0000-0000-000000000000']::uuid[], 'Wrong pair')$$, '42501', NULL, 'it holds the proposal''s two chapters');
SELECT throws_ok($$INSERT INTO interchapter_workspaces (proposal_id, org_ids, title) VALUES ('a2331000-0000-0000-0000-000000000001',
  ARRAY['a233aaaa-0000-0000-0000-000000000000', 'a233bbbb-0000-0000-0000-000000000000', 'a233cccc-0000-0000-0000-000000000000']::uuid[], 'Three')$$, '42501', NULL, 'and no third');
SELECT lives_ok($$INSERT INTO interchapter_workspaces (id, proposal_id, org_ids, title) VALUES ('a2332000-0000-0000-0000-000000000001', 'a2331000-0000-0000-0000-000000000001',
  ARRAY['a233aaaa-0000-0000-0000-000000000000', 'a233bbbb-0000-0000-0000-000000000000']::uuid[], 'Joint mixer')$$, 'A''s social chair opens it');
SELECT throws_ok($$UPDATE interchapter_workspaces SET org_ids = org_ids || 'a233cccc-0000-0000-0000-000000000000'::uuid$$, '42501', NULL, 'nobody adds a third chapter later');

-- ── Who reads and writes it ──────────────────────────────────
RESET ROLE;
CREATE TEMP TABLE used (n int, sees bigint, wrote int);
GRANT ALL ON used TO authenticated;
CREATE FUNCTION pg_temp.try_all() RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_rows int;
BEGIN
  DELETE FROM used;
  FOR i IN 1..7 LOOP
    PERFORM pg_temp.act_as(i);
    UPDATE interchapter_workspaces SET title = 'by ' || i;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    INSERT INTO used VALUES (i, (SELECT count(*) FROM interchapter_workspaces), v_rows);
  END LOOP;
END;
$$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.try_all();
SELECT results_eq('SELECT * FROM used ORDER BY n', $$VALUES (1, 1::bigint, 1), (2, 1, 1), (3, 0, 0), (4, 0, 0), (5, 0, 0), (6, 0, 0), (7, 0, 0)$$,
  'both social chairs use it; a member, the treasurer, a suspended officer, a third chapter and a former member do not');
SELECT pg_temp.act_as(6);
SELECT throws_ok($$INSERT INTO interchapter_workspaces (proposal_id, org_ids, title) VALUES ('a2331000-0000-0000-0000-000000000001',
  ARRAY['a233aaaa-0000-0000-0000-000000000000', 'a233bbbb-0000-0000-0000-000000000000']::uuid[], 'C')$$, '42501', NULL, 'a third chapter cannot open one for them');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT is((SELECT count(*) FROM interchapter_workspaces), 0::bigint, 'a signed-out person sees nothing');

-- ── Access ends at once ──────────────────────────────────────
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
UPDATE org_members SET status = 'removed' WHERE user_id = 'a2330000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(1);
SELECT is((SELECT count(*) FROM interchapter_workspaces), 0::bigint, 'someone who leaves their chapter loses it');
SELECT pg_temp.act_as(2);
SELECT is((SELECT count(*) FROM interchapter_workspaces), 1::bigint, 'the other chapter keeps it');
SELECT lives_ok($$UPDATE interchapter_proposals SET status = 'cancelled'$$, 'until a chapter withdraws');
SELECT is((SELECT count(*) FROM interchapter_workspaces), 0::bigint, 'and then it closes');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
