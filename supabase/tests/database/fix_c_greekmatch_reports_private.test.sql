-- Officers cannot read GreekMatch reports (migration 303).
-- People: 1 member who reports, 2 president who is reported, 3 another officer.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3030000-0000-0000-0000-00000000000' || g)::uuid, 'gm303-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c303aaaa-0000-0000-0000-000000000000', 'Reports', 'fraternity', 'C303ONE1', 'c303-one');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('c303aaaa-0000-0000-0000-000000000000', 'c3030000-0000-0000-0000-000000000001', 'general_member', 'active'),
  ('c303aaaa-0000-0000-0000-000000000000', 'c3030000-0000-0000-0000-000000000002', 'president', 'active'),
  ('c303aaaa-0000-0000-0000-000000000000', 'c3030000-0000-0000-0000-000000000003', 'vice_president', 'active');
INSERT INTO audit_logs (org_id, actor_id, action, resource_id) VALUES
  ('c303aaaa-0000-0000-0000-000000000000', 'c3030000-0000-0000-0000-000000000001', 'other_thing', 'x');

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3030000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT lives_ok($$INSERT INTO audit_logs (org_id, actor_id, action, resource_id, metadata) VALUES
  ('c303aaaa-0000-0000-0000-000000000000', auth.uid(), 'greekmatch_report', 'c3030000-0000-0000-0000-000000000002', '{"reason":"private"}')$$,
  'a member can file a report');

DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT is((SELECT count(*) FROM audit_logs WHERE action = 'greekmatch_report'), 0::bigint, 'the officer it is about cannot read it');
SELECT is((SELECT count(*) FROM audit_logs WHERE action = 'other_thing'), 1::bigint, 'the rest of the log reads as before');
DELETE FROM audit_logs WHERE action = 'greekmatch_report';
UPDATE audit_logs SET metadata = '{}' WHERE action = 'greekmatch_report';

DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT is((SELECT count(*) FROM audit_logs WHERE action = 'greekmatch_report'), 0::bigint, 'nor can another officer');

RESET ROLE;
SELECT is((SELECT metadata ->> 'reason' FROM audit_logs WHERE action = 'greekmatch_report' AND org_id = 'c303aaaa-0000-0000-0000-000000000000'),
  'private', 'and it is still there, unchanged, for the platform team');

SELECT * FROM finish();
ROLLBACK;
