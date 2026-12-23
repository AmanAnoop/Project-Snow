-- Agent 08 follow-up (157): door check-in still works once private member
-- details are locked (Agent 14's migration 218). The lock is applied inside
-- this test, so the check holds whichever pull request lands first.
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- Same lock as migration 218: signed-in people lose six private columns.
DO $$
DECLARE v_cols text;
BEGIN
  SELECT string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position) INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'member_profiles'
    AND c.column_name NOT IN ('phone', 'birthday', 'emergency_contact_name',
      'emergency_contact_phone', 'emergency_contact_relation', 'notes');
  EXECUTE 'REVOKE SELECT ON public.member_profiles FROM anon';
  EXECUTE 'REVOKE SELECT ON public.member_profiles FROM authenticated';
  EXECUTE format('GRANT SELECT (%s) ON public.member_profiles TO authenticated', v_cols);
END
$$;

INSERT INTO auth.users (id, email) VALUES
  ('08700000-0000-0000-0000-000000000001', 'owner-087@test.local'),
  ('08700000-0000-0000-0000-000000000011', 'm1-087@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('087aaaaa-0000-0000-0000-000000000000', 'Eight Seven', 'fraternity', 'EIGHT087', 'eightseven');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('087aaaaa-0000-0000-0000-000000000000', '08700000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('087aaaaa-0000-0000-0000-000000000000', '08700000-0000-0000-0000-000000000011', 'general_member', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, phone) VALUES
  ('08720000-0000-0000-0000-000000000011', '087aaaaa-0000-0000-0000-000000000000', '08700000-0000-0000-0000-000000000011', 'Jake One', 'm1-087@test.local', '555-0100'),
  ('08720000-0000-0000-0000-000000000012', '087aaaaa-0000-0000-0000-000000000000', NULL, 'Sam Two', 'm2-087@test.local', '555-0101');
INSERT INTO events (id, org_id, title, type, starts_at, status, created_by) VALUES
  ('08730000-0000-0000-0000-000000000001', '087aaaaa-0000-0000-0000-000000000000', 'Chapter', 'chapter_meeting', now() + interval '1 hour', 'upcoming', '08700000-0000-0000-0000-000000000001');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"08700000-0000-0000-0000-000000000001","role":"authenticated"}', true);

SELECT throws_ok($$SELECT phone FROM member_profiles LIMIT 1$$, '42501', NULL,
  'the lock is in place: a signed-in officer cannot read phone numbers directly');
SELECT is(public.event_door_check_in('08730000-0000-0000-0000-000000000001', 'member', '08720000-0000-0000-0000-000000000011') ->> 'result',
  'checked_in', 'an officer can still check in a member who never RSVP''d');
SELECT is(public.event_door_check_in('08730000-0000-0000-0000-000000000001', 'member', '08720000-0000-0000-0000-000000000011') ->> 'result',
  'already', 'a second scan is still told the member is already in');
SELECT is(public.event_door_check_in('08730000-0000-0000-0000-000000000001', 'member', '08720000-0000-0000-0000-000000000012') ->> 'name',
  'Sam Two', 'a member with no login can still be checked in, by name');
SELECT is((SELECT user_id FROM event_rsvps WHERE member_id = '08720000-0000-0000-0000-000000000011'),
  '08700000-0000-0000-0000-000000000011'::uuid, 'the new RSVP is linked to the member''s login');
SELECT throws_ok($$SELECT public.event_door_check_in('08730000-0000-0000-0000-000000000001', 'member', '08720000-0000-0000-0000-000000000099')$$,
  'P0002', NULL, 'an unknown member is still refused');
SELECT is(public.event_door_undo_check_in('08730000-0000-0000-0000-000000000001', 'rsvp',
    (SELECT id FROM event_rsvps WHERE member_id = '08720000-0000-0000-0000-000000000011')) ->> 'result',
  'undone', 'undo still works');

SELECT set_config('request.jwt.claims', '{"sub":"08700000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.event_door_check_in('08730000-0000-0000-0000-000000000001', 'member', '08720000-0000-0000-0000-000000000012')$$,
  '42501', NULL, 'a general member still cannot check anyone in');
SELECT is(public.event_rsvp_set('08730000-0000-0000-0000-000000000001', 'maybe') ->> 'status', 'maybe',
  'a member can still RSVP with the lock in place');

SELECT * FROM finish();
ROLLBACK;
