-- Per-organization daily text limit (migration 072).
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES ('e0000000-0000-0000-0000-000000000001', 'sms-member@test.local');
INSERT INTO organizations (id, name, type, invite_code) VALUES
  ('eeeeeeee-0000-0000-0000-00000000000a', 'SMS A', 'fraternity', 'SMSA0001'),
  ('eeeeeeee-0000-0000-0000-00000000000b', 'SMS B', 'fraternity', 'SMSB0001');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('eeeeeeee-0000-0000-0000-00000000000a', 'e0000000-0000-0000-0000-000000000001', 'president', 'active');

SELECT is(reserve_sms_quota('eeeeeeee-0000-0000-0000-00000000000a', 2), true, 'first text of the day is allowed');
SELECT is(reserve_sms_quota('eeeeeeee-0000-0000-0000-00000000000a', 2), true, 'second text is allowed');
SELECT is(reserve_sms_quota('eeeeeeee-0000-0000-0000-00000000000a', 2), false, 'the text past the limit is refused');
SELECT is((SELECT sent FROM sms_usage_daily WHERE org_id = 'eeeeeeee-0000-0000-0000-00000000000a'), 2, 'a refused text is not counted');
SELECT is(reserve_sms_quota('eeeeeeee-0000-0000-0000-00000000000b', 2), true, 'another organization has its own allowance');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"e0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$SELECT reserve_sms_quota('eeeeeeee-0000-0000-0000-00000000000a', 100000)$$, '42501', NULL, 'an officer cannot call the limit function with their own limit');
SELECT is((SELECT count(*) FROM sms_usage_daily), 0::bigint, 'and cannot read the usage table');
SELECT throws_ok($$UPDATE sms_usage_daily SET sent = 0; INSERT INTO sms_usage_daily (org_id, day, sent) VALUES ('eeeeeeee-0000-0000-0000-00000000000a', '2000-01-01', 0)$$, '42501', NULL, 'or reset it');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
