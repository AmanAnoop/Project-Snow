-- Request limits are counted in the database, so every server shares one count (migration 321). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── Two servers at the same moment ───────────────────────────
-- On real connections. Local and CI databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a321_one', 'a321_two']) AS c;
SELECT extensions.dblink_exec('a321_one', $$DELETE FROM public.rate_limits WHERE key LIKE 'a321-%'$$);
SELECT extensions.dblink_exec(c, 'SET ROLE service_role') FROM unnest(ARRAY['a321_one', 'a321_two']) AS c;
CREATE FUNCTION pg_temp.ask(p_server text, p_key text, p_limit integer) RETURNS text LANGUAGE sql AS $$
  SELECT r FROM extensions.dblink(p_server, format('SELECT CASE WHEN allowed THEN ''yes'' ELSE ''no'' END FROM public.take_rate_limit(%L, %s, 600)', p_key, p_limit)) AS t(r text);
$$;
SELECT is(pg_temp.ask('a321_one', 'a321-shared', 3), 'yes', 'server one: the first of three');
SELECT is(pg_temp.ask('a321_two', 'a321-shared', 3), 'yes', 'server two: the second');
SELECT is(pg_temp.ask('a321_one', 'a321-shared', 3), 'yes', 'server one: the third');
SELECT is(pg_temp.ask('a321_two', 'a321-shared', 3), 'no', 'server two: refused, though it has only seen two');
SELECT is(pg_temp.ask('a321_two', 'a321-other', 3), 'yes', 'another key has its own count');

SELECT extensions.dblink_exec('a321_one', 'BEGIN');
SELECT is(pg_temp.ask('a321_one', 'a321-once', 1), 'yes', 'one place left, and server one takes it');
SELECT extensions.dblink_send_query('a321_two', $$SELECT CASE WHEN allowed THEN 'yes' ELSE 'no' END FROM public.take_rate_limit('a321-once', 1, 600)$$);
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a321_two'), 1, 'server two, at the same moment, waits for that count');
SELECT extensions.dblink_exec('a321_one', 'COMMIT');
SELECT is((SELECT r FROM extensions.dblink_get_result('a321_two') AS t(r text)), 'no', 'and is refused');
SELECT * FROM extensions.dblink_get_result('a321_two') AS t(r text);
SELECT extensions.dblink_exec('a321_one', 'RESET ROLE');
SELECT extensions.dblink_exec('a321_one', $$DELETE FROM public.rate_limits WHERE key LIKE 'a321-%'$$);
SELECT is((SELECT count(*) FROM rate_limits WHERE key LIKE 'a321-%'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a321_one', 'a321_two']) AS c;

-- ── The window ───────────────────────────────────────────────
CREATE FUNCTION pg_temp.take(p_key text, p_limit integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  SET LOCAL ROLE service_role;
  SELECT allowed || ' ' || CASE WHEN retry_after BETWEEN 590 AND 600 THEN 'full' ELSE retry_after::text END INTO v FROM public.take_rate_limit(p_key, p_limit, 600);
  RESET ROLE;
  RETURN v;
END;
$$;
SELECT is(pg_temp.take('w321', 1), 'true 0', 'the first request is allowed');
SELECT is(pg_temp.take('w321', 1), 'false full', 'the next is told to wait for the rest of the window');
SELECT pg_temp.take('w321', 1) FROM generate_series(1, 20);
SELECT is((SELECT hits FROM rate_limits WHERE key = 'w321'), 2, 'refused requests don''t grow the count');
SELECT cmp_ok((SELECT resets_at FROM rate_limits WHERE key = 'w321'), '<=', now() + interval '601 seconds', 'or make the wait longer');
UPDATE rate_limits SET resets_at = now() - interval '1 second' WHERE key = 'w321';
SELECT is(pg_temp.take('w321', 1), 'true 0', 'when the window is over it starts again');
INSERT INTO rate_limits (key, hits, resets_at) SELECT 'old321-' || g, 1, now() - interval '1 day' FROM generate_series(1, 7) g;
SELECT pg_temp.take('w321', 100), pg_temp.take('w321', 100);
SELECT is((SELECT count(*) FROM rate_limits WHERE key LIKE 'old321-%'), 0::bigint, 'finished counters are cleared a few at a time');
SET LOCAL ROLE service_role;
SELECT throws_ok('SELECT * FROM take_rate_limit(''w321'', 0, 60)', '22023', NULL, 'a limit of nothing is refused');
SELECT throws_ok('SELECT * FROM take_rate_limit(''w321'', 1, 100000)', '22023', NULL, 'and a window longer than a day');
SELECT throws_ok('SELECT * FROM rate_limits', '42501', NULL, 'the server reads the counters only through the function');

-- ── Everyone else ────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT throws_ok('SELECT * FROM take_rate_limit(''x'', 1, 60)', '42501', NULL, 'someone signed in can''t use up a limit');
SELECT throws_ok('SELECT * FROM rate_limits', '42501', NULL, 'or read the counters');
SELECT throws_ok('DELETE FROM rate_limits', '42501', NULL, 'or clear them');
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT * FROM take_rate_limit(''x'', 1, 60)', '42501', NULL, 'nor can someone signed out');
SELECT throws_ok('DELETE FROM rate_limits', '42501', NULL, 'or clear them');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
