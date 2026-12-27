-- Sensitive records and ballots (migration 066). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'owner-a@test.local'),
  ('a0000000-0000-0000-0000-000000000002', 'risk-a@test.local'),
  ('a0000000-0000-0000-0000-000000000003', 'social-a@test.local'),
  ('a0000000-0000-0000-0000-000000000004', 'member-a@test.local'),
  ('a0000000-0000-0000-0000-000000000007', 'standards-a@test.local'),
  ('b0000000-0000-0000-0000-000000000002', 'member-b@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'ALPHA123', 'alphaslug'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'Beta',  'fraternity', 'BETA1234', 'betaslug');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000002', 'risk_manager', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000003', 'social_chair', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000004', 'general_member', 'active'),
  ('aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000007', 'standards_chair', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000000', 'b0000000-0000-0000-0000-000000000002', 'general_member', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('a2000000-0000-0000-0000-000000000007', 'aaaaaaaa-0000-0000-0000-000000000000', 'a0000000-0000-0000-0000-000000000007', 'Standards A', 'standards-a@test.local');
INSERT INTO incident_reports (id, org_id, incident_date, description, severity, status) VALUES
  ('a9000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', now(), 'anonymous report', 'medium', 'open');
INSERT INTO standards_cases (id, org_id, respondent_id, respondent_name, case_type, description, status) VALUES
  ('a9100000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'a2000000-0000-0000-0000-000000000007', 'Standards A', 'conduct', 'case about the chair', 'open'),
  ('a9100000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', NULL, 'Someone else', 'conduct', 'another case', 'open');
INSERT INTO governance_votes (id, org_id, title, options, votes, status) VALUES
  ('a9200000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000000', 'Raise dues?', '["Yes","No"]'::jsonb, '{"a0000000-0000-0000-0000-000000000001":"Yes"}'::jsonb, 'open'),
  ('a9200000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000000', 'Old vote', '["Yes","No"]'::jsonb, '{}'::jsonb, 'closed');

SET LOCAL ROLE authenticated;

-- social chair: an officer, but not for sensitive records
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM incident_reports), 0::bigint, 'social chair cannot read incident reports');
SELECT is((SELECT count(*) FROM standards_cases), 0::bigint, 'social chair cannot read discipline cases');
SELECT lives_ok($$INSERT INTO incident_reports (org_id, incident_date, description, severity, status, reported_by) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', now(), 'x', 'low', 'open', 'a0000000-0000-0000-0000-000000000003')$$, 'any member can still file an incident report');
SELECT is((SELECT count(*) FROM incident_reports), 1::bigint, 'and can see the report they filed');

-- risk manager
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM incident_reports), 2::bigint, 'risk manager reads incident reports');
SELECT lives_ok($$UPDATE incident_reports SET status = 'resolved' WHERE id = 'a9000000-0000-0000-0000-000000000001'$$, 'risk manager can resolve an incident');
SELECT is((SELECT count(*) FROM standards_cases), 0::bigint, 'risk manager cannot read discipline cases');

-- standards chair is the respondent of the case
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM standards_cases), 1::bigint, 'standards chair reads discipline cases, except one that names them');
UPDATE standards_cases SET status = 'dismissed' WHERE id = 'a9100000-0000-0000-0000-000000000001';
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT status::text FROM standards_cases WHERE id = 'a9100000-0000-0000-0000-000000000001'), 'open', 'the respondent cannot dismiss their own case');

-- general member: votes
SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM governance_votes), 2::bigint, 'member can list votes');
SELECT throws_ok($$SELECT votes FROM governance_votes$$, '42501', NULL, 'member cannot read the ballots column');
SELECT throws_ok($$INSERT INTO governance_votes (org_id, title, options, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000000', 'Fake', '["Yes"]'::jsonb, 'open')$$, '42501', NULL, 'member cannot create a vote');
UPDATE governance_votes SET status = 'closed' WHERE id = 'a9200000-0000-0000-0000-000000000001';
SELECT lives_ok($$SELECT cast_governance_ballot('a9200000-0000-0000-0000-000000000001', 'No')$$, 'member can cast a ballot (their close attempt did nothing)');
SELECT throws_ok($$SELECT cast_governance_ballot('a9200000-0000-0000-0000-000000000001', 'Maybe')$$, '22023', NULL, 'an option that is not on the ballot is rejected');
SELECT throws_ok($$SELECT cast_governance_ballot('a9200000-0000-0000-0000-000000000002', 'Yes')$$, 'P0001', NULL, 'a closed vote rejects ballots');

-- another chapter
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT throws_ok($$SELECT cast_governance_ballot('a9200000-0000-0000-0000-000000000001', 'Yes')$$, 'P0002', NULL, 'another chapter cannot vote');
SELECT is((SELECT count(*) FROM governance_votes), 0::bigint, 'another chapter cannot list votes');

RESET ROLE;
SELECT is((SELECT votes FROM governance_votes WHERE id = 'a9200000-0000-0000-0000-000000000001'),
  '{"a0000000-0000-0000-0000-000000000001":"Yes","a0000000-0000-0000-0000-000000000004":"No"}'::jsonb,
  'ballots merge: the earlier ballot is kept and the new one added');

SELECT * FROM finish();
ROLLBACK;
