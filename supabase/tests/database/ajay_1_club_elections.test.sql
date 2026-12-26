-- Club elections: one function casts every vote (migration 272). Run with: supabase test db
-- People: 1 owner, 2 and 3 members, 4 suspended member, 5 alumni, 6 another club's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2340000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p234-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a234aaaa-0000-0000-0000-000000000000', 'Voting club', 'general_org', 'A234ONE1', 'a234-one'),
  ('a234bbbb-0000-0000-0000-000000000000', 'Other club', 'general_org', 'A234TWO2', 'a234-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a234aaaa-0000-0000-0000-000000000000', 'a2340000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('a234aaaa-0000-0000-0000-000000000000', 'a2340000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a234aaaa-0000-0000-0000-000000000000', 'a2340000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a234aaaa-0000-0000-0000-000000000000', 'a2340000-0000-0000-0000-000000000004', 'general_member', 'suspended'),
  ('a234aaaa-0000-0000-0000-000000000000', 'a2340000-0000-0000-0000-000000000005', 'alumni', 'alumni'),
  ('a234bbbb-0000-0000-0000-000000000000', 'a2340000-0000-0000-0000-000000000006', 'owner', 'active');
-- Elections: 1 open, 2 open (other candidates), 3 draft, 4 not open yet, 5 past its closing time.
INSERT INTO club_elections (id, org_id, title, position, status, opens_at, closes_at) VALUES
  ('a2341000-0000-0000-0000-000000000001', 'a234aaaa-0000-0000-0000-000000000000', 'President', 'President', 'open', now() - interval '1 hour', NULL),
  ('a2341000-0000-0000-0000-000000000002', 'a234aaaa-0000-0000-0000-000000000000', 'Treasurer', 'Treasurer', 'open', now() - interval '1 hour', now() + interval '1 day'),
  ('a2341000-0000-0000-0000-000000000003', 'a234aaaa-0000-0000-0000-000000000000', 'Draft', 'Other', 'draft', NULL, NULL),
  ('a2341000-0000-0000-0000-000000000004', 'a234aaaa-0000-0000-0000-000000000000', 'Later', 'Other', 'open', now() + interval '1 day', NULL),
  ('a2341000-0000-0000-0000-000000000005', 'a234aaaa-0000-0000-0000-000000000000', 'Ended', 'Other', 'open', now() - interval '2 days', now() - interval '1 day');
-- Candidate 1n and 2n stand in election n.
INSERT INTO club_election_candidates (id, election_id, org_id, display_name)
SELECT ('a2342000-0000-0000-0000-0000000000' || c || e)::uuid, ('a2341000-0000-0000-0000-00000000000' || e)::uuid,
  'a234aaaa-0000-0000-0000-000000000000', 'Candidate ' || c || e
FROM generate_series(1, 5) e, generate_series(1, 2) c;

-- Person n votes for candidate c in election e: 'voted' or the error code.
CREATE FUNCTION pg_temp.vote(n int, e int, c text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a2340000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  PERFORM public.cast_club_vote(('a2341000-0000-0000-0000-00000000000' || e)::uuid, ('a2342000-0000-0000-0000-0000000000' || c)::uuid);
  RETURN 'voted';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.vote(2, 1, '11'), 'voted', 'a member votes');
SELECT is(pg_temp.vote(2, 1, '21'), 'voted', 'and changes their vote');
SELECT is(pg_temp.vote(3, 1, '21'), 'voted', 'another member votes');
SELECT is(pg_temp.vote(1, 1, '11'), 'voted', 'so does the owner');
SELECT is(pg_temp.vote(2, 1, '12'), 'P0001', 'not for a candidate in a different election');
SELECT is(pg_temp.vote(2, 3, '13'), 'P0001', 'not in a draft');
SELECT is(pg_temp.vote(2, 4, '14'), 'P0001', 'not before it opens');
SELECT is(pg_temp.vote(2, 5, '15'), 'P0001', 'not after its closing time');
SELECT is(pg_temp.vote(4, 1, '11'), 'P0002', 'a suspended member cannot vote');
SELECT is(pg_temp.vote(5, 1, '11'), 'P0002', 'nor can an alum');
SELECT is(pg_temp.vote(6, 1, '11'), 'P0002', 'nor another club''s owner');

-- The page is told the same thing the vote is checked against.
SELECT set_config('request.jwt.claims', '{"sub":"a2340000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT results_eq($$SELECT right(election_id::text, 1), state FROM club_election_states('a234aaaa-0000-0000-0000-000000000000') ORDER BY election_id$$,
  $$VALUES ('1', 'open'), ('2', 'open'), ('3', 'draft'), ('4', 'upcoming'), ('5', 'closed')$$, 'an election marked open is upcoming before it opens and closed after its closing time');
SELECT set_config('request.jwt.claims', '{"sub":"a2340000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM club_election_states('a234aaaa-0000-0000-0000-000000000000')), 0::bigint, 'another club is told nothing');

-- ── Ballots stay secret ──────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2340000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok('SELECT count(*) FROM club_election_votes', '42501', NULL, 'the owner cannot read ballots');
SELECT throws_ok($$INSERT INTO club_election_votes (election_id, org_id, voter_user_id, candidate_id) VALUES ('a2341000-0000-0000-0000-000000000001',
  'a234aaaa-0000-0000-0000-000000000000', 'a2340000-0000-0000-0000-000000000003', 'a2342000-0000-0000-0000-000000000011')$$, '42501', NULL, 'or write one');
SELECT throws_ok('UPDATE club_election_votes SET candidate_id = candidate_id', '42501', NULL, 'or change one');
SELECT throws_ok('DELETE FROM club_election_votes', '42501', NULL, 'or remove one');
SELECT is((SELECT count(*) FROM club_election_results('a234aaaa-0000-0000-0000-000000000000') WHERE election_id = 'a2341000-0000-0000-0000-000000000001'),
  0::bigint, 'there is no count while voting is open, even for the owner');
SELECT is((SELECT count(*) FROM club_election_results('a234aaaa-0000-0000-0000-000000000000')), 2::bigint, 'only the ended election shows results');
SELECT set_config('request.jwt.claims', '{"sub":"a2340000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT results_eq($$SELECT election_id, candidate_id FROM my_club_votes('a234aaaa-0000-0000-0000-000000000000')$$,
  $$VALUES ('a2341000-0000-0000-0000-000000000001'::uuid, 'a2342000-0000-0000-0000-000000000021'::uuid)$$, 'a member sees their own latest choice, once');

-- ── Closing ──────────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a2340000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$UPDATE club_elections SET status = 'closed', closes_at = now() WHERE id = 'a2341000-0000-0000-0000-000000000001'$$, 'the owner closes the election');
SELECT is(pg_temp.vote(3, 1, '11'), 'P0001', 'nobody votes after that');
SELECT results_eq($$SELECT candidate_id, votes FROM club_election_results('a234aaaa-0000-0000-0000-000000000000')
    WHERE election_id = 'a2341000-0000-0000-0000-000000000001' ORDER BY candidate_id$$,
  $$VALUES ('a2342000-0000-0000-0000-000000000011'::uuid, 1::bigint), ('a2342000-0000-0000-0000-000000000021'::uuid, 2::bigint)$$,
  'and every member sees the count: one ballot each');
SELECT set_config('request.jwt.claims', '{"sub":"a2340000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM club_election_results('a234aaaa-0000-0000-0000-000000000000')) + (SELECT count(*) FROM my_club_votes('a234aaaa-0000-0000-0000-000000000000')),
  0::bigint, 'another club sees nothing');
RESET ROLE;
UPDATE club_elections SET status = 'open', opens_at = now() + interval '0', closes_at = now() - interval '1 minute' WHERE id = 'a2341000-0000-0000-0000-000000000001';
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.vote(3, 1, '11'), 'voted', 'a reopened election takes votes again');

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT cast_club_vote('a2341000-0000-0000-0000-000000000001', 'a2342000-0000-0000-0000-000000000011')$$, '42501', NULL, 'a signed-out person cannot vote');
SELECT throws_ok($$SELECT * FROM club_election_results('a234aaaa-0000-0000-0000-000000000000')$$, '42501', NULL, 'or read results');
SELECT throws_ok('SELECT count(*) FROM club_election_votes', '42501', NULL, 'or ballots');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
