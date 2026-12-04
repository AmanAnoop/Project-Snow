-- Per-person daily AI request limit (migration 073).
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) VALUES
  ('a1000000-0000-0000-0000-000000000001', 'ai-one@test.local'),
  ('a1000000-0000-0000-0000-000000000002', 'ai-two@test.local');

SELECT is(reserve_ai_quota('a1000000-0000-0000-0000-000000000001', 2), true, 'first request of the day is allowed');
SELECT is(reserve_ai_quota('a1000000-0000-0000-0000-000000000001', 2), true, 'second request is allowed');
SELECT is(reserve_ai_quota('a1000000-0000-0000-0000-000000000001', 2), false, 'the request past the limit is refused');
SELECT is((SELECT requests FROM ai_usage_daily WHERE user_id = 'a1000000-0000-0000-0000-000000000001'), 2, 'a refused request is not counted');
SELECT is(reserve_ai_quota('a1000000-0000-0000-0000-000000000002', 2), true, 'another person has their own allowance');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a1000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$SELECT reserve_ai_quota('a1000000-0000-0000-0000-000000000001', 100000)$$, '42501', NULL, 'a signed-in person cannot call the limit function with their own limit');
SELECT is((SELECT count(*) FROM ai_usage_daily), 0::bigint, 'and cannot read the usage table');
SELECT throws_ok($$UPDATE ai_usage_daily SET requests = 0; INSERT INTO ai_usage_daily (user_id, day, requests) VALUES ('a1000000-0000-0000-0000-000000000001', '2000-01-01', 0)$$, '42501', NULL, 'or reset it');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
