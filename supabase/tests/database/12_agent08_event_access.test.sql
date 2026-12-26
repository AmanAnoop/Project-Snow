-- Agent 08 (220, written as 158): one-night door access from the President (Agent 03's
-- event grants), and events, polls, surveys and trips on the shared
-- permission checks.
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- President (…01), social chair (…02), treasurer (…03), advisor (…04),
-- secretary (…05), members (…11 helper, …12, …13).
INSERT INTO auth.users (id, email) VALUES
  ('08800000-0000-0000-0000-000000000001', 'pres-088@test.local'),
  ('08800000-0000-0000-0000-000000000002', 'social-088@test.local'),
  ('08800000-0000-0000-0000-000000000003', 'treas-088@test.local'),
  ('08800000-0000-0000-0000-000000000004', 'adv-088@test.local'),
  ('08800000-0000-0000-0000-000000000005', 'sec-088@test.local'),
  ('08800000-0000-0000-0000-000000000011', 'm1-088@test.local'),
  ('08800000-0000-0000-0000-000000000012', 'm2-088@test.local'),
  ('08800000-0000-0000-0000-000000000013', 'm3-088@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('088aaaaa-0000-0000-0000-000000000000', 'Eight Eight', 'fraternity', 'EIGHT088', 'eighteight');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000001', 'president', 'active'),
  ('088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000002', 'social_chair', 'active'),
  ('088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000003', 'treasurer', 'active'),
  ('088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000004', 'advisor', 'active'),
  ('088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000005', 'secretary', 'active'),
  ('088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000011', 'general_member', 'active'),
  ('088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000012', 'general_member', 'active'),
  ('088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000013', 'general_member', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('08820000-0000-0000-0000-000000000011', '088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000011', 'Helper One', 'm1-088@test.local'),
  ('08820000-0000-0000-0000-000000000012', '088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000012', 'Member Two', 'm2-088@test.local'),
  ('08820000-0000-0000-0000-000000000013', '088aaaaa-0000-0000-0000-000000000000', '08800000-0000-0000-0000-000000000013', 'Member Three', 'm3-088@test.local');
INSERT INTO pnm_leads (id, org_id, full_name) VALUES
  ('08890000-0000-0000-0000-000000000001', '088aaaaa-0000-0000-0000-000000000000', 'Pat Rushee');
INSERT INTO events (id, org_id, title, type, starts_at, ends_at, status, created_by) VALUES
  ('08830000-0000-0000-0000-000000000001', '088aaaaa-0000-0000-0000-000000000000', 'Tonight', 'brotherhood', now(), now() + interval '4 hours', 'upcoming', '08800000-0000-0000-0000-000000000001'),
  ('08830000-0000-0000-0000-000000000002', '088aaaaa-0000-0000-0000-000000000000', 'Next week', 'brotherhood', now() + interval '7 days', now() + interval '7 days 4 hours', 'upcoming', '08800000-0000-0000-0000-000000000001');
INSERT INTO event_pnm_invites (id, event_id, org_id, pnm_id) VALUES
  ('08891000-0000-0000-0000-000000000001', '08830000-0000-0000-0000-000000000001', '088aaaaa-0000-0000-0000-000000000000', '08890000-0000-0000-0000-000000000001');
INSERT INTO event_polls (id, event_id, question, options) VALUES
  ('08840000-0000-0000-0000-000000000001', '08830000-0000-0000-0000-000000000001', 'Pizza?', '["Yes", "No"]');
INSERT INTO incident_reports (id, org_id, event_id, description, severity, status, incident_date) VALUES
  ('08850000-0000-0000-0000-000000000001', '088aaaaa-0000-0000-0000-000000000000', '08830000-0000-0000-0000-000000000001', 'Tonight: spilled drink', 'low', 'open', now()),
  ('08850000-0000-0000-0000-000000000002', '088aaaaa-0000-0000-0000-000000000000', NULL, 'Chapter-wide matter', 'high', 'open', now());

SET LOCAL ROLE authenticated;

-- ═══ Before any grant ════════════════════════════════════════
SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_door_check_in('08830000-0000-0000-0000-000000000001', 'member', '08820000-0000-0000-0000-000000000012')$$,
  '42501', NULL, 'a member without door access cannot check anyone in');

SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_door_check_in('08830000-0000-0000-0000-000000000001', 'member', '08820000-0000-0000-0000-000000000012')$$,
  '42501', NULL, 'the treasurer no longer works the door (no scan_tickets)');

-- ═══ The President names a door helper and an incidents helper ═══
SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$SELECT public.set_event_access('08830000-0000-0000-0000-000000000001', '08800000-0000-0000-0000-000000000011', 'scan_tickets', true)$$,
  'the President gives a member door access for tonight');
SELECT lives_ok($$SELECT public.set_event_access('08830000-0000-0000-0000-000000000001', '08800000-0000-0000-0000-000000000011', 'manage_incidents', true)$$,
  'and incidents access for tonight');

SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.set_event_access('08830000-0000-0000-0000-000000000001', '08800000-0000-0000-0000-000000000012', 'scan_tickets', true)$$,
  'P0002', NULL, 'only the President or owner gives event access');

-- ═══ The helper at tonight's door ════════════════════════════
SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is(public.event_door_check_in('08830000-0000-0000-0000-000000000001', 'member', '08820000-0000-0000-0000-000000000012') ->> 'result',
  'checked_in', 'the helper checks a member in');
SELECT is(public.event_door_check_in('08830000-0000-0000-0000-000000000001', 'member', '08820000-0000-0000-0000-000000000012') ->> 'result',
  'already', 'a second scan is told they are already in');
SELECT is(public.event_door_add_guest('08830000-0000-0000-0000-000000000001', '  Taylor Guest  ') ->> 'name',
  'Taylor Guest', 'the helper adds a walk-in guest');
SELECT is(public.event_door_undo_check_in('08830000-0000-0000-0000-000000000001', 'rsvp',
    (SELECT id FROM event_rsvps WHERE member_id = '08820000-0000-0000-0000-000000000012')) ->> 'result',
  'undone', 'the helper can undo a check-in');
SELECT throws_ok($$SELECT public.event_door_check_in('08830000-0000-0000-0000-000000000001', 'pnm', '08891000-0000-0000-0000-000000000001')$$,
  '42501', NULL, 'the helper cannot check in recruits (the recruit list stays officers only)');
SELECT is((SELECT count(*) FROM event_pnm_invites), 0::bigint, 'the helper cannot read the recruit list');
SELECT throws_ok($$SELECT public.event_door_check_in('08830000-0000-0000-0000-000000000002', 'member', '08820000-0000-0000-0000-000000000012')$$,
  '42501', NULL, 'the access is for tonight''s event only');
SELECT is(public.event_rsvp_set('08830000-0000-0000-0000-000000000002', 'going') ->> 'status', 'going', 'the helper can RSVP like any member');
SELECT throws_ok($$UPDATE event_rsvps SET checked_in = true WHERE member_id = '08820000-0000-0000-0000-000000000011'$$,
  '42501', NULL, 'straight to the table: the helper still cannot mark a check-in');

-- Incidents: tonight's report, not the chapter's other records.
SELECT is((SELECT array_agg(id) FROM incident_reports), ARRAY['08850000-0000-0000-0000-000000000001'::uuid],
  'the incidents helper sees tonight''s report only');
SELECT lives_ok($$UPDATE incident_reports SET status = 'resolved' WHERE id = '08850000-0000-0000-0000-000000000001'$$,
  'and can update it');
UPDATE incident_reports SET status = 'resolved' WHERE id = '08850000-0000-0000-0000-000000000002';

-- ═══ The access ends ═════════════════════════════════════════
SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$SELECT public.set_event_access('08830000-0000-0000-0000-000000000001', '08800000-0000-0000-0000-000000000011', 'scan_tickets', false)$$,
  'the President ends door access');
SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_door_check_in('08830000-0000-0000-0000-000000000001', 'member', '08820000-0000-0000-0000-000000000013')$$,
  '42501', NULL, 'once ended, the helper cannot check anyone in');

RESET ROLE;
SELECT set_config('request.jwt.claims', '', true);
UPDATE event_access_grants SET expires_at = now() - interval '1 minute'
WHERE user_id = '08800000-0000-0000-0000-000000000011' AND permission = 'manage_incidents';
SELECT is((SELECT status FROM incident_reports WHERE id = '08850000-0000-0000-0000-000000000002'), 'open',
  'the helper did not change the chapter-wide report');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM incident_reports), 0::bigint, 'once the night is over, the incidents helper sees nothing');

-- ═══ Polls, survey results and trips on the shared checks ════
SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000003","role":"authenticated"}', true);
UPDATE event_polls SET question = 'Treasurer edit' WHERE id = '08840000-0000-0000-0000-000000000001';
SELECT throws_ok($$SELECT public.event_survey_summary('08830000-0000-0000-0000-000000000001')$$,
  'P0002', NULL, 'the treasurer cannot read survey results (no manage_events)');
SELECT is(public.can_manage_org_travel('088aaaaa-0000-0000-0000-000000000000'), false, 'the treasurer does not manage trips');

SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_survey_summary('08830000-0000-0000-0000-000000000001')$$,
  'P0002', NULL, 'the advisor cannot read survey results (no manage_events)');

SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT question FROM event_polls WHERE id = '08840000-0000-0000-0000-000000000001'), 'Pizza?', 'the treasurer''s poll edit did nothing');
SELECT lives_ok($$UPDATE event_polls SET question = 'Pizza tonight?' WHERE id = '08840000-0000-0000-0000-000000000001'$$,
  'the social chair (manage_events) can edit a poll');
SELECT is((SELECT question FROM event_polls WHERE id = '08840000-0000-0000-0000-000000000001'), 'Pizza tonight?', 'the edit is saved');
SELECT is((public.event_survey_summary('08830000-0000-0000-0000-000000000001') ->> 'responses')::int, 0, 'the social chair can read survey results');
SELECT is(public.event_door_check_in('08830000-0000-0000-0000-000000000001', 'pnm', '08891000-0000-0000-0000-000000000001') ->> 'result',
  'checked_in', 'an officer with scan_tickets still checks in recruits');

SELECT set_config('request.jwt.claims', '{"sub":"08800000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is(public.can_manage_org_travel('088aaaaa-0000-0000-0000-000000000000'), true, 'the secretary (edit_roster) still manages trips');

SELECT * FROM finish();
ROLLBACK;
