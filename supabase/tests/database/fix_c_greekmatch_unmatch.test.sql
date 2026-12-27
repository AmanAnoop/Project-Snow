-- Each person changes only their own side of a match (migration 323).
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3230000-0000-0000-0000-00000000000' || g)::uuid, 'gm323-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES
  ('c3230000-0000-0000-0000-000000000001', 'c3230000-0000-0000-0000-000000000002'),
  ('c3230000-0000-0000-0000-000000000001', 'c3230000-0000-0000-0000-000000000003');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c3230000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$UPDATE greekmatch_matches SET user_b_unmatched = true WHERE user_b_id = 'c3230000-0000-0000-0000-000000000002'$$,
  '42501', 'You can only unmatch for yourself', 'not the other person''s side');
SELECT lives_ok($$UPDATE greekmatch_matches SET user_a_unmatched = true WHERE user_b_id = 'c3230000-0000-0000-0000-000000000002'$$,
  'your own side');
SELECT throws_ok($$UPDATE greekmatch_matches SET user_a_unmatched = false WHERE user_b_id = 'c3230000-0000-0000-0000-000000000002'$$,
  '42501', 'You can only unmatch for yourself', 'and it is not undone');
SELECT throws_ok($$UPDATE greekmatch_matches SET user_a_unmatched = NULL WHERE user_b_id = 'c3230000-0000-0000-0000-000000000002'$$,
  '42501', 'You can only unmatch for yourself', 'nor blanked');
SELECT throws_ok($$UPDATE greekmatch_matches SET user_b_unmatched = NULL WHERE user_b_id = 'c3230000-0000-0000-0000-000000000002'$$,
  '42501', 'You can only unmatch for yourself', 'and the other side cannot be blanked either');
SELECT throws_ok($$UPDATE greekmatch_matches SET id = gen_random_uuid() WHERE user_b_id = 'c3230000-0000-0000-0000-000000000002'$$,
  '42501', NULL, 'the match keeps its id');
-- A block still ends the other match on both sides.
SELECT lives_ok($$INSERT INTO greekmatch_blocks (blocker_id, blocked_id)
  VALUES (auth.uid(), 'c3230000-0000-0000-0000-000000000003')$$, 'blocking');
RESET ROLE;
SELECT is((SELECT user_a_unmatched AND user_b_unmatched FROM greekmatch_matches
  WHERE user_b_id = 'c3230000-0000-0000-0000-000000000003'), true, 'ends the match for both');

SELECT * FROM finish();
ROLLBACK;
