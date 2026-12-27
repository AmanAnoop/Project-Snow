-- A task and its people are saved together or not at all (migration 362). Run with: supabase test db
-- 1 president, 2 and 3 members, 4 suspended president, 5 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── Two tries at the same moment ─────────────────────────────
-- On real connections. Local and CI databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a362_one', 'a362_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$ DELETE FROM public.organizations WHERE id = 'a362cccc-0000-0000-0000-000000000000'; $$::text AS sql;
SELECT extensions.dblink_exec('a362_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a362_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a362cccc-0000-0000-0000-000000000000', 'Race 362', 'fraternity', 'A362RACE', 'a362-race');
  INSERT INTO public.member_profiles (id, org_id, full_name, email) VALUES
    ('a3621000-0000-0000-0000-000000000011', 'a362cccc-0000-0000-0000-000000000000', 'Ben Cole', 'ben1@p362.test'), ('a3621000-0000-0000-0000-000000000012', 'a362cccc-0000-0000-0000-000000000000', 'Ben Stone', 'ben2@p362.test');
$$);
CREATE TEMP TABLE try AS SELECT who, format('SELECT public.create_task(%L, %L) ->> ''title''',
  '{"id":"a3626000-0000-0000-0000-000000000001","org_id":"a362cccc-0000-0000-0000-000000000000","title":"Book the DJ","assignee_name":"' || who || '"}',
  '[{"user_id":null,"member_id":"' || member || '","assignee_name":"' || who || '"}]') AS sql
FROM (VALUES ('Ben Cole', 'a3621000-0000-0000-0000-000000000011'), ('Ben Stone', 'a3621000-0000-0000-0000-000000000012')) AS v(who, member);
SELECT extensions.dblink_exec('a362_one', 'BEGIN');
SELECT is((SELECT t FROM extensions.dblink('a362_one', sql) AS r(t text)), 'Book the DJ', 'the first try saves') FROM try WHERE who = 'Ben Cole';
SELECT extensions.dblink_send_query('a362_two', sql) FROM try WHERE who = 'Ben Stone';
-- Up to five seconds for the second to reach the first one's row.
DO $$ BEGIN FOR i IN 1..50 LOOP
  EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'a362_two' AND wait_event_type = 'Lock');
  PERFORM pg_sleep(0.1);
END LOOP; END $$;
SELECT is(extensions.dblink_is_busy('a362_two'), 1, 'the second try waits for it');
SELECT extensions.dblink_exec('a362_one', 'COMMIT');
SELECT throws_ok($$SELECT * FROM extensions.dblink_get_result('a362_two') AS r(t text)$$, '23505', NULL, 'and is refused, because the task is there');
SELECT is((SELECT string_agg(t.title || ' for ' || a.assignee_name, ', ') FROM tasks t JOIN task_assignees a ON a.task_id = t.id WHERE t.org_id = 'a362cccc-0000-0000-0000-000000000000'), 'Book the DJ for Ben Cole', 'the first task keeps its person');
SELECT * FROM extensions.dblink_get_result('a362_two', false) AS r(t text);
SELECT extensions.dblink_exec('a362_one', sql) FROM cleanup;
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a362_one', 'a362_two']) AS c;

INSERT INTO auth.users (id, email) SELECT ('a3620000-0000-0000-0000-00000000000' || g)::uuid, 'p362-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a362aaaa-0000-0000-0000-000000000000', 'Chapter 362', 'fraternity', 'A362ONE1', 'a362-one'), ('a362bbbb-0000-0000-0000-000000000000', 'Other 362', 'fraternity', 'A362TWO2', 'a362-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 5 THEN 'a362bbbb-0000-0000-0000-000000000000' ELSE 'a362aaaa-0000-0000-0000-000000000000' END::uuid, ('a3620000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'president', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (4, 'president', 'suspended'), (5, 'owner', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a3621000-0000-0000-0000-00000000000' || n)::uuid, 'a362aaaa-0000-0000-0000-000000000000', CASE WHEN n < 4 THEN ('a3620000-0000-0000-0000-00000000000' || n)::uuid END, 'Ben ' || n, 'ben' || n || '@p362.test' FROM generate_series(1, 4) n;

CREATE FUNCTION pg_temp.act_as(n int) RETURNS text LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a3620000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.person(n int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('user_id', CASE WHEN n < 4 THEN 'a3620000-0000-0000-0000-00000000000' || n END, 'member_id', 'a3621000-0000-0000-0000-00000000000' || n, 'assignee_name', 'Ben ' || n);
$$;
CREATE FUNCTION pg_temp.new_task(p_id int, p_org text, p_people jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT public.create_task(jsonb_build_object('id', 'a3626000-0000-0000-0000-00000000000' || p_id, 'org_id', p_org || '-0000-0000-0000-000000000000', 'title', 'Book the DJ', 'tags', '["party", "music"]'::jsonb, 'due_date', '2027-01-10'), p_people) ->> 'title';
$$;
CREATE FUNCTION pg_temp.people(p_id int) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(assignee_name, ', ' ORDER BY assignee_name) FROM public.task_assignees WHERE task_id = ('a3626000-0000-0000-0000-00000000000' || p_id)::uuid;
$$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(1);
SELECT is(pg_temp.new_task(2, 'a362aaaa', jsonb_build_array(pg_temp.person(2), pg_temp.person(4))), 'Book the DJ', 'an officer adds a task for two people');
SELECT is(pg_temp.people(2), 'Ben 2, Ben 4', 'both are on it, also the one without an account');
SELECT is((SELECT concat_ws(' ', status, priority, array_to_string(tags, '+')) FROM tasks WHERE id = 'a3626000-0000-0000-0000-000000000002'), 'todo medium party+music', 'what wasn''t sent has its usual value');

SELECT throws_ok($$SELECT pg_temp.new_task(3, 'a362aaaa', '[{"user_id":null,"member_id":"a3621000-0000-0000-0000-000000000099","assignee_name":"Nobody"}]')$$, '23503', NULL, 'a person who doesn''t exist stops it');
SELECT is((SELECT count(*) FROM tasks WHERE id = 'a3626000-0000-0000-0000-000000000003'), 0::bigint, 'and no task is left behind');

-- ── Changes ──────────────────────────────────────────────────
SELECT throws_ok($$SELECT change_task('a3626000-0000-0000-0000-000000000002', '{"title":"Other"}', '[{"user_id":null,"member_id":"a3621000-0000-0000-0000-000000000099","assignee_name":"Nobody"}]')$$, '23503', NULL, 'a change to someone who doesn''t exist fails');
SELECT is((SELECT title FROM tasks WHERE id = 'a3626000-0000-0000-0000-000000000002') || ' for ' || pg_temp.people(2), 'Book the DJ for Ben 2, Ben 4', 'the title and the people are as they were');
SELECT is(change_task('a3626000-0000-0000-0000-000000000002', '{"title":"Book a band"}', NULL) ->> 'title', 'Book a band', 'a new title');
SELECT is(pg_temp.people(2), 'Ben 2, Ben 4', 'leaves the people alone');
SELECT is(change_task('a3626000-0000-0000-0000-000000000002', '{"org_id":"a362bbbb-0000-0000-0000-000000000000","created_by":null}', jsonb_build_array(pg_temp.person(3))) ->> 'org_id', 'a362aaaa-0000-0000-0000-000000000000', 'a task can''t be moved to another chapter');
SELECT is(pg_temp.people(2), 'Ben 3', 'new people take the place of the old ones');
SELECT lives_ok($$SELECT change_task('a3626000-0000-0000-0000-000000000002', '{}', '[]')$$, 'or nobody');
SELECT is(pg_temp.people(2), NULL, 'then nobody is on it');

-- ── Who ──────────────────────────────────────────────────────
SELECT pg_temp.act_as(2);
SELECT is(pg_temp.new_task(4, 'a362aaaa', jsonb_build_array(pg_temp.person(3))), 'Book the DJ', 'a member adds a task, as before');
SELECT pg_temp.act_as(5);
SELECT throws_ok($$SELECT pg_temp.new_task(5, 'a362aaaa', '[]')$$, '42501', NULL, 'another chapter''s owner can''t add one here');
SELECT throws_ok($$SELECT change_task('a3626000-0000-0000-0000-000000000004', '{"title":"Mine"}', '[]')$$, 'P0001', NULL, 'or change one');
RESET ROLE;
SELECT is(pg_temp.people(4), 'Ben 3', 'it keeps its person');
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT create_task('{}', '[]')$$, '42501', NULL, 'a signed-out person can''t');
SELECT throws_ok($$SELECT change_task('a3626000-0000-0000-0000-000000000004', '{}', '[]')$$, '42501', NULL, 'nor change one');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
