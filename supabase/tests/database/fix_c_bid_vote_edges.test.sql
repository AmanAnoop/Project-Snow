-- Bid votes at the edges (migration 357). Run with: supabase test db
-- People: 1 president, 2-5 general members.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3450000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p345-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES ('a345aaaa-0000-0000-0000-000000000000', 'Chapter 345', 'fraternity', 'A345ONE1', 'a345-one');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'a345aaaa-0000-0000-0000-000000000000', ('a3450000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, CASE WHEN g = 1 THEN 'president' ELSE 'general_member' END, 'active' FROM generate_series(1, 5) g;
INSERT INTO pnm_leads (id, org_id, full_name) SELECT ('a3454000-0000-0000-0000-00000000000' || g)::uuid, 'a345aaaa-0000-0000-0000-000000000000', 'Recruit ' || g FROM generate_series(1, 2) g;
INSERT INTO pnm_bid_votes (id, org_id, pnm_id, opened_by, threshold_numerator, threshold_denominator)
SELECT ('a3455000-0000-0000-0000-00000000000' || g)::uuid, 'a345aaaa-0000-0000-0000-000000000000', ('a3454000-0000-0000-0000-00000000000' || g)::uuid,
  'a3450000-0000-0000-0000-000000000001', 1, 2 FROM generate_series(1, 2) g;
-- Vote 1: two yes, one no, and one yes from someone who then leaves. Vote 2: nobody.
INSERT INTO pnm_bid_ballots (org_id, vote_id, voter_id, choice)
SELECT 'a345aaaa-0000-0000-0000-000000000000', 'a3455000-0000-0000-0000-000000000001', ('a3450000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, c
FROM (VALUES (1, 'yes'), (2, 'yes'), (3, 'no'), (4, 'no')) AS p(g, c);
UPDATE org_members SET status = 'removed' WHERE user_id = 'a3450000-0000-0000-0000-000000000002';

SELECT set_config('request.jwt.claims', '{"sub":"a3450000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT results_eq($$SELECT yes_votes, no_votes, abstain_votes, eligible_voters FROM pnm_bid_vote_counts('a3455000-0000-0000-0000-000000000001')$$,
  $$VALUES (1, 2, 0, 4)$$, 'someone who left is not counted while it is open');
-- Whatever is sent, the database records its own count.
SELECT lives_ok($$UPDATE pnm_bid_votes SET status = 'closed', outcome = 'passed', yes_count = 9, no_count = 0, eligible_count = 9
  WHERE id = 'a3455000-0000-0000-0000-000000000001'$$, 'closing');
SELECT results_eq($$SELECT outcome, yes_count, no_count, eligible_count FROM pnm_bid_votes WHERE id = 'a3455000-0000-0000-0000-000000000001'$$,
  $$VALUES ('failed'::text, 1, 2, 4)$$, 'the recorded result is the count at close');
SELECT throws_ok($$INSERT INTO pnm_bid_ballots (org_id, vote_id, voter_id, choice) VALUES
  ('a345aaaa-0000-0000-0000-000000000000', 'a3455000-0000-0000-0000-000000000001', 'a3450000-0000-0000-0000-000000000001', 'yes')$$,
  '42501', 'This vote is closed', 'a ballot after the close is refused');
SELECT lives_ok($$UPDATE pnm_bid_votes SET status = 'closed', outcome = 'passed' WHERE id = 'a3455000-0000-0000-0000-000000000002'$$, 'closing an empty vote');
SELECT is((SELECT outcome FROM pnm_bid_votes WHERE id = 'a3455000-0000-0000-0000-000000000002'), 'failed', 'a vote nobody cast fails');
SELECT throws_ok($$SELECT * FROM pnm_bid_tally('a3455000-0000-0000-0000-000000000001', 'a345aaaa-0000-0000-0000-000000000000', 'members')$$,
  '42501', NULL, 'the internal count cannot be called');

-- A third vote at two thirds, tied one to one. Its rule can't be loosened, on its own or while closing.
RESET ROLE;
INSERT INTO pnm_leads (id, org_id, full_name) VALUES ('a3454000-0000-0000-0000-000000000003', 'a345aaaa-0000-0000-0000-000000000000', 'Recruit 3');
INSERT INTO pnm_bid_votes (id, org_id, pnm_id, opened_by, threshold_numerator, threshold_denominator) VALUES
  ('a3455000-0000-0000-0000-000000000003', 'a345aaaa-0000-0000-0000-000000000000', 'a3454000-0000-0000-0000-000000000003', 'a3450000-0000-0000-0000-000000000001', 2, 3);
INSERT INTO pnm_bid_ballots (org_id, vote_id, voter_id, choice)
SELECT 'a345aaaa-0000-0000-0000-000000000000', 'a3455000-0000-0000-0000-000000000003', ('a3450000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, c
FROM (VALUES (1, 'yes'), (3, 'no')) AS p(g, c);
SELECT throws_ok($$UPDATE pnm_bid_votes SET threshold_numerator = 1, threshold_denominator = 2 WHERE id = 'a3455000-0000-0000-0000-000000000003'$$,
  '42501', NULL, 'the pass mark cannot change while it is open, even past the API');
SELECT throws_ok($$UPDATE pnm_bid_votes SET eligibility = 'officers' WHERE id = 'a3455000-0000-0000-0000-000000000003'$$,
  '42501', NULL, 'nor who may vote');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$UPDATE pnm_bid_votes SET status = 'closed', threshold_numerator = 1, threshold_denominator = 2 WHERE id = 'a3455000-0000-0000-0000-000000000003'$$,
  '42501', NULL, 'nor in the same step as closing');
SELECT lives_ok($$UPDATE pnm_bid_votes SET status = 'closed', outcome = 'passed' WHERE id = 'a3455000-0000-0000-0000-000000000003'$$, 'closing the tie');
SELECT results_eq($$SELECT outcome, yes_count, no_count FROM pnm_bid_votes WHERE id = 'a3455000-0000-0000-0000-000000000003'$$,
  $$VALUES ('failed'::text, 1, 1)$$, 'a tie fails under the two thirds it opened with');

SELECT * FROM finish();
ROLLBACK;
