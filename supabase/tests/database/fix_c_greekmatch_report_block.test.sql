-- A report blocks the reported person (migration 310). People: 1 reports 2.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3070000-0000-0000-0000-00000000000' || g)::uuid, 'gm307-' || g || '@test.local' FROM generate_series(1, 2) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c307aaaa-0000-0000-0000-000000000000', 'Reports', 'fraternity', 'C307ONE1', 'c307-one');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c307aaaa-0000-0000-0000-000000000000', ('c3070000-0000-0000-0000-00000000000' || g)::uuid, 'general_member', 'active' FROM generate_series(1, 2) g;
INSERT INTO greekmatch_matches (user_a_id, user_b_id) VALUES ('c3070000-0000-0000-0000-000000000001', 'c3070000-0000-0000-0000-000000000002');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"c3070000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT lives_ok($$INSERT INTO audit_logs (org_id, actor_id, action, resource_id) VALUES
  ('c307aaaa-0000-0000-0000-000000000000', auth.uid(), 'greekmatch_report', 'c3070000-0000-0000-0000-000000000002')$$, 'a report is filed');
SELECT is((SELECT blocked_id FROM greekmatch_blocks), 'c3070000-0000-0000-0000-000000000002'::uuid, 'and the person is blocked');
SELECT is((SELECT count(*) FROM greekmatch_matches), 0::bigint, 'and the match is over');
SELECT lives_ok($$INSERT INTO audit_logs (org_id, actor_id, action, resource_id) VALUES
  ('c307aaaa-0000-0000-0000-000000000000', auth.uid(), 'greekmatch_report', 'c3070000-0000-0000-0000-000000000002')$$, 'a second report is accepted');
SELECT lives_ok($$INSERT INTO audit_logs (org_id, actor_id, action, resource_id) VALUES
  ('c307aaaa-0000-0000-0000-000000000000', auth.uid(), 'greekmatch_report', 'not-a-person')$$, 'an odd report is still kept');

SELECT * FROM finish();
ROLLBACK;
