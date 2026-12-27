-- Club elections through a tie and a withdrawn candidate (migration 272).
-- People: 1 owner, 2 and 3 members.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3840000-0000-0000-0000-00000000000' || g)::uuid, 'p384-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c384aaaa-0000-0000-0000-000000000000', 'Tie club', 'general_org', 'C384ONE1', 'c384-one');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c384aaaa-0000-0000-0000-000000000000', ('c3840000-0000-0000-0000-00000000000' || g)::uuid,
  CASE WHEN g = 1 THEN 'owner' ELSE 'general_member' END, 'active' FROM generate_series(1, 3) g;
INSERT INTO club_elections (id, org_id, title, position, status, opens_at) VALUES
  ('c3841000-0000-0000-0000-000000000001', 'c384aaaa-0000-0000-0000-000000000000', 'President', 'President', 'open', now() - interval '1 hour');
INSERT INTO club_election_candidates (id, election_id, org_id, display_name)
SELECT ('c3842000-0000-0000-0000-00000000000' || g)::uuid, 'c3841000-0000-0000-0000-000000000001',
  'c384aaaa-0000-0000-0000-000000000000', 'Candidate ' || g FROM generate_series(1, 3) g;

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3840000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.vote(n int, c int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.sign_in(n);
  PERFORM public.cast_club_vote('c3841000-0000-0000-0000-000000000001', ('c3842000-0000-0000-0000-00000000000' || c)::uuid);
END;
$$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.vote(2, 3); PERFORM pg_temp.vote(3, 2); PERFORM pg_temp.sign_in(1); END $$;

-- ── A candidate withdraws ────────────────────────────────────
SELECT lives_ok($$DELETE FROM club_election_candidates WHERE id = 'c3842000-0000-0000-0000-000000000003'$$,
  'an officer removes a candidate who withdraws');
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT is((SELECT count(*) FROM my_club_votes('c384aaaa-0000-0000-0000-000000000000')), 0::bigint,
  'whoever chose them has no vote now');
SELECT lives_ok($$SELECT pg_temp.vote(2, 1)$$, 'and can vote again');

-- ── A tie ────────────────────────────────────────────────────
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is((SELECT count(*) FROM club_election_results('c384aaaa-0000-0000-0000-000000000000')), 0::bigint,
  'the officer sees no count while voting runs');
SELECT lives_ok($$UPDATE club_elections SET status = 'closed', closes_at = now() WHERE id = 'c3841000-0000-0000-0000-000000000001'$$,
  'the election is closed');
SELECT results_eq($$SELECT candidate_id, votes FROM club_election_results('c384aaaa-0000-0000-0000-000000000000') ORDER BY candidate_id$$,
  $$VALUES ('c3842000-0000-0000-0000-000000000001'::uuid, 1::bigint), ('c3842000-0000-0000-0000-000000000002'::uuid, 1::bigint)$$,
  'a tie is shown as it is, and the withdrawn candidate is gone');

SELECT * FROM finish();
ROLLBACK;
