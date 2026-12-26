-- Tryout coordinator access. Run with: supabase test db
--
-- A tryout coordinator runs tryouts (manage_tryouts): sees candidates, adds
-- them and scores them. Creating events needs manage_events, which this role
-- does not have. The captain checks are the control: a role that has both.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'captain-c@test.local'),
  ('c0000000-0000-0000-0000-000000000002', 'tryouts-c@test.local'),
  ('c0000000-0000-0000-0000-000000000003', 'player-c@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('cccccccc-0000-0000-0000-000000000000', 'Club Soccer', 'club_sports', 'SOCCER12', 'soccerslug');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('cccccccc-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-000000000001', 'captain', 'active'),
  ('cccccccc-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-000000000002', 'tryout_coordinator', 'active'),
  ('cccccccc-0000-0000-0000-000000000000', 'c0000000-0000-0000-0000-000000000003', 'player', 'active');
INSERT INTO sports_tryouts (id, org_id, candidate_name) VALUES
  ('c5000000-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000000', 'Existing candidate');

SET LOCAL ROLE authenticated;

-- Control: the captain can run tryouts and create events
SELECT set_config('request.jwt.claims', '{"sub":"c0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM sports_tryouts), 1::bigint, 'captain sees tryout candidates');
SELECT lives_ok($$INSERT INTO sports_tryouts (org_id, candidate_name) VALUES ('cccccccc-0000-0000-0000-000000000000', 'Added by captain')$$,
  'captain can add a tryout candidate');
SELECT lives_ok($$INSERT INTO events (org_id, title, starts_at) VALUES ('cccccccc-0000-0000-0000-000000000000', 'Captain practice', now() + interval '2 days')$$,
  'captain can create an event');

-- The tryout coordinator runs tryouts, and only tryouts
SELECT set_config('request.jwt.claims', '{"sub":"c0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM sports_tryouts), 2::bigint, 'tryout coordinator sees tryout candidates');
SELECT lives_ok($$INSERT INTO sports_tryouts (org_id, candidate_name) VALUES ('cccccccc-0000-0000-0000-000000000000', 'Added by coordinator')$$,
  'tryout coordinator can add a tryout candidate');
UPDATE sports_tryouts SET overall_score = 8 WHERE id = 'c5000000-0000-0000-0000-000000000001';
SELECT is((SELECT overall_score FROM sports_tryouts WHERE id = 'c5000000-0000-0000-0000-000000000001'), 8::numeric,
  'tryout coordinator can score a candidate, and the score is saved');
SELECT throws_ok($$INSERT INTO events (org_id, title, starts_at) VALUES ('cccccccc-0000-0000-0000-000000000000', 'Tryout day', now() + interval '3 days')$$,
  '42501', NULL, 'tryout coordinator cannot create an event');

-- A player still cannot touch tryouts
SELECT set_config('request.jwt.claims', '{"sub":"c0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM sports_tryouts), 0::bigint, 'player cannot see tryout candidates');
SELECT throws_ok($$INSERT INTO sports_tryouts (org_id, candidate_name) VALUES ('cccccccc-0000-0000-0000-000000000000', 'Added by player')$$,
  '42501', NULL, 'player cannot add a tryout candidate');

SELECT * FROM finish();
ROLLBACK;
