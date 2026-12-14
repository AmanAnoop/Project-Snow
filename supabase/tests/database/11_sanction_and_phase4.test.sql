-- Events that need sanction are held until risk approval (migration 083);
-- recruitment ballots are private (086); maintenance requests are visible to
-- the requester and officers only (087).
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- Chapter A: owner (…01), member (…04), second member (…06).
INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'owner-a@test.local'),
  ('a0000000-0000-0000-0000-000000000004', 'member-a@test.local'),
  ('a0000000-0000-0000-0000-000000000006', 'member2-a@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'ALPHA123', 'alphaslug');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000006', 'general_member', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'Member A', 'membera@test.local');
INSERT INTO pnm_leads (id, org_id, full_name) VALUES
  ('a9000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'Pat Rushee');

-- ── Owner creates events ─────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

SELECT lives_ok($$INSERT INTO events (id, org_id, title, type, starts_at, status, alcohol, off_campus, expected_attendance, created_by)
  VALUES ('a3000000-0000-0000-0000-000000000011', 'aaaaaaaa-0000-0000-0000-000000000000', 'Mixer', 'mixer', now() + interval '10 days', 'upcoming', true, true, 120, 'a0000000-0000-0000-0000-000000000001')$$,
  'officer can create a mixer');
SELECT lives_ok($$INSERT INTO events (id, org_id, title, type, starts_at, status, created_by)
  VALUES ('a3000000-0000-0000-0000-000000000012', 'aaaaaaaa-0000-0000-0000-000000000000', 'Chapter meeting', 'chapter_meeting', now() + interval '2 days', 'upcoming', 'a0000000-0000-0000-0000-000000000001')$$,
  'officer can create a chapter meeting');

SELECT is((SELECT status::text FROM events WHERE id = 'a3000000-0000-0000-0000-000000000011'), 'draft',
  'a mixer with alcohol, off campus, 120 guests is held as a draft');
SELECT is((SELECT awaiting_risk_approval FROM events WHERE id = 'a3000000-0000-0000-0000-000000000011'), true,
  'the held mixer is marked as awaiting risk approval');
SELECT is((SELECT status::text FROM events WHERE id = 'a3000000-0000-0000-0000-000000000012'), 'upcoming',
  'a low-risk event is published straight away');

UPDATE events SET status = 'upcoming' WHERE id = 'a3000000-0000-0000-0000-000000000011';
SELECT is((SELECT status::text FROM events WHERE id = 'a3000000-0000-0000-0000-000000000011'), 'draft',
  'publishing the mixer before approval leaves it a draft');
SELECT throws_ok($$UPDATE events SET risk_approved = true WHERE id = 'a3000000-0000-0000-0000-000000000011'$$,
  'P0001', NULL, 'an event cannot be marked risk-approved without an approved checklist');

-- Recruitment: open a bid vote.
SELECT lives_ok($$INSERT INTO pnm_bid_votes (id, org_id, pnm_id, opened_by)
  VALUES ('a9100000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a9000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001')$$,
  'owner can open a bid vote');

-- ── Member A ─────────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);

SELECT is((SELECT count(*) FROM events WHERE id = 'a3000000-0000-0000-0000-000000000011'), 0::bigint,
  'members cannot see an event held for approval');
SELECT is((SELECT count(*) FROM events WHERE id = 'a3000000-0000-0000-0000-000000000012'), 1::bigint,
  'members can see a published event');
SELECT throws_ok($$INSERT INTO event_rsvps (event_id, member_id, status) VALUES ('a3000000-0000-0000-0000-000000000011', 'a2000000-0000-0000-0000-000000000004', 'going')$$,
  NULL, NULL, 'members cannot RSVP to an event held for approval');

SELECT lives_ok($$INSERT INTO pnm_bid_ballots (org_id, vote_id, voter_id, choice)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a9100000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004', 'yes')$$,
  'an eligible member can vote on an open bid');
SELECT throws_ok($$INSERT INTO pnm_bid_ballots (org_id, vote_id, voter_id, choice)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a9100000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000006', 'no')$$,
  '42501', NULL, 'a member cannot cast a ballot as someone else');
SELECT throws_ok($$SELECT * FROM pnm_bid_vote_counts('a9100000-0000-0000-0000-000000000001')$$,
  'P0002', NULL, 'members cannot read the running count');

SELECT lives_ok($$INSERT INTO maintenance_requests (org_id, submitted_by, description, status)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'Leaky sink', 'open')$$,
  'a member can file a maintenance request');
SELECT throws_ok($$INSERT INTO maintenance_requests (org_id, submitted_by, description, status)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'Already fixed', 'resolved')$$,
  '42501', NULL, 'a member cannot file a request that is already resolved');

-- ── Member A2 ────────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM pnm_bid_ballots), 0::bigint, 'members cannot read other members'' ballots');
SELECT is((SELECT count(*) FROM maintenance_requests), 0::bigint, 'members cannot read other members'' maintenance requests');

-- ── Owner ────────────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM pnm_bid_ballots), 0::bigint, 'officers cannot read individual ballots either');
SELECT is((SELECT yes_votes FROM pnm_bid_vote_counts('a9100000-0000-0000-0000-000000000001')), 1,
  'the owner sees the count');
SELECT is((SELECT count(*) FROM maintenance_requests), 1::bigint, 'officers see maintenance requests');

SELECT * FROM finish();
ROLLBACK;
