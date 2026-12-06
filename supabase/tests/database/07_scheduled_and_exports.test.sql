BEGIN;
SELECT plan(7);

INSERT INTO auth.users (id, email) VALUES ('70000000-0000-0000-0000-000000000001', 'sched-officer@test.local');
INSERT INTO organizations (id, name, type, invite_code)
VALUES ('70000000-0000-0000-0000-0000000000aa', 'Sched Test', 'fraternity', 'SCHED070');

INSERT INTO scheduled_messages (id, org_id, channel, title, body, audience, created_by, scheduled_for, status) VALUES
  ('70000000-0000-0000-0000-0000000000b1', '70000000-0000-0000-0000-0000000000aa', 'announcement', 'Due', 'x', '{all}', '70000000-0000-0000-0000-000000000001', now() - interval '1 minute', 'scheduled'),
  ('70000000-0000-0000-0000-0000000000b2', '70000000-0000-0000-0000-0000000000aa', 'announcement', 'Later', 'x', '{all}', '70000000-0000-0000-0000-000000000001', now() + interval '1 day', 'scheduled'),
  ('70000000-0000-0000-0000-0000000000b3', '70000000-0000-0000-0000-0000000000aa', 'announcement', 'Cancelled', 'x', '{all}', '70000000-0000-0000-0000-000000000001', now() - interval '1 minute', 'cancelled');

SELECT is(claim_scheduled_message('70000000-0000-0000-0000-0000000000b1'), true, 'the first sender claims a due message');
SELECT is(claim_scheduled_message('70000000-0000-0000-0000-0000000000b1'), false, 'a second sender cannot claim the same message');
SELECT is((SELECT status FROM scheduled_messages WHERE id = '70000000-0000-0000-0000-0000000000b1'), 'sending', 'a claimed message is marked as sending');
SELECT is(claim_scheduled_message('70000000-0000-0000-0000-0000000000b2'), false, 'a message that is not due yet cannot be claimed');
SELECT is(claim_scheduled_message('70000000-0000-0000-0000-0000000000b3'), false, 'a cancelled message cannot be claimed');

-- The incident export reads these columns; it used to ask for one that does not exist.
SELECT has_column('incident_reports', 'incident_date', 'incident export column exists');
SELECT hasnt_column('incident_reports', 'report_type', 'the export must not select report_type');

SELECT * FROM finish();
ROLLBACK;
