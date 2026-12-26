-- Alerts to a device belong to one person at a time (migration 290). Run with: supabase test db
-- People: 1 had the phone first, 2 signs in on it next, 3 someone else.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2900000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p290-' || g || '@test.local' FROM generate_series(1, 3) g;
CREATE FUNCTION pg_temp.act_as(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a2900000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.owners() RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(right(user_id::text, 1) || ':' || right(endpoint, 1), ' ' ORDER BY endpoint, user_id) FROM public.push_subscriptions WHERE endpoint LIKE 'https://push.test/p290-%';
$$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(1);
SELECT lives_ok($$SELECT claim_push_device('https://push.test/p290-a', 'key', 'secret', 'Phone')$$, 'person 1 turns alerts on');
SELECT lives_ok($$SELECT claim_push_device('https://push.test/p290-b', 'key-b', 'secret-b')$$, 'and on a laptop');
SELECT lives_ok($$SELECT claim_push_device('https://push.test/p290-a', 'key', 'secret', 'Phone')$$, 'doing it again changes nothing');
SELECT is(pg_temp.owners(), '1:a 1:b', 'one row for each device');

SELECT pg_temp.act_as(2);
SELECT lives_ok($$SELECT claim_push_device('https://push.test/p290-a', 'key', 'secret', 'Phone')$$, 'person 2 signs in on the phone');
SELECT is(pg_temp.owners(), '2:a 1:b', 'the phone is theirs alone; the laptop is untouched');

SELECT pg_temp.act_as(3);
SELECT throws_ok($$SELECT claim_push_device('https://push.test/p290-a', 'guess', 'guess')$$, '42501', NULL, 'the address alone does not move a device');
SELECT is(pg_temp.owners(), '2:a 1:b', 'and nothing was lost by trying');
SELECT throws_ok($$SELECT claim_push_device('', 'key', 'secret')$$, '23514', NULL, 'a claim needs a real address');
SELECT throws_ok($$INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES
  ('a2900000-0000-0000-0000-000000000003', 'https://push.test/p290-a', 'x', 'x')$$, '42501', NULL, 'nobody adds a device around this step');
SELECT is((SELECT count(*) FROM push_subscriptions), 0::bigint, 'or sees someone else''s');
DELETE FROM push_subscriptions;
SELECT is(pg_temp.owners(), '2:a 1:b', 'or removes one');

SELECT pg_temp.act_as(2);
DELETE FROM push_subscriptions WHERE endpoint = 'https://push.test/p290-a';
SELECT is(pg_temp.owners(), '1:b', 'signing out removes your own');

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT claim_push_device('https://push.test/p290-a', 'key', 'secret')$$, '42501', NULL, 'a signed-out person claims nothing');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
