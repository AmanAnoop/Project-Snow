-- A member's to-dos in one read, quick for a chapter of 148 (migration 338). Run with: supabase test db
-- People: 1 to 148 members of one chapter (1 is a new member, 2 is the president), 149 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

CREATE FUNCTION pg_temp.id(kind text, n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('a338' || kind || '-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
INSERT INTO auth.users (id, email) SELECT pg_temp.id('0000', n), 'p338-' || n || '@test.local' FROM generate_series(1, 149) n;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('a338aaaa-0000-0000-0000-000000000000', 'Big chapter', 'fraternity', 'A338ONE1', 'a338-one', '{"study_hours_weekly_goal": 4}'), ('a338bbbb-0000-0000-0000-000000000000', 'Other', 'fraternity', 'A338TWO2', 'a338-two', '{}');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 149 THEN 'a338bbbb-0000-0000-0000-000000000000' ELSE 'a338aaaa-0000-0000-0000-000000000000' END::uuid, pg_temp.id('0000', n), CASE n WHEN 2 THEN 'president' WHEN 149 THEN 'owner' ELSE 'general_member' END, 'active' FROM generate_series(1, 149) n;
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, membership_status, forms_required, forms_completed)
SELECT pg_temp.id('0001', n), CASE WHEN n = 149 THEN 'a338bbbb-0000-0000-0000-000000000000' ELSE 'a338aaaa-0000-0000-0000-000000000000' END::uuid, pg_temp.id('0000', n), 'Person ' || n, 'm' || n || '@p338.test',
  (CASE n WHEN 1 THEN 'new_member' ELSE 'active' END)::member_status, 5, 3 FROM generate_series(1, 149) n;
-- A year of a busy chapter. Events 1 to 60 are past, 61 to 70 are in the next ten days.
INSERT INTO events (id, org_id, title, type, starts_at) SELECT pg_temp.id('0002', n), 'a338aaaa-0000-0000-0000-000000000000', 'Event ' || n, 'other', now() + (n - 60) * interval '1 day' - interval '1 hour' FROM generate_series(1, 70) n;
INSERT INTO event_rsvps (event_id, member_id, status) SELECT pg_temp.id('0002', e), pg_temp.id('0001', m), 'going' FROM generate_series(1, 68) e, generate_series(1, 148) m WHERE NOT (m = 1 AND e > 64);
INSERT INTO forms (id, org_id, title, event_id) SELECT pg_temp.id('0003', n), 'a338aaaa-0000-0000-0000-000000000000', 'Form ' || n, CASE WHEN n > 38 THEN pg_temp.id('0002', n + 24) END FROM generate_series(1, 40) n;
INSERT INTO form_responses (form_id, member_id, responses) SELECT pg_temp.id('0003', f), pg_temp.id('0001', m), '{}' FROM generate_series(1, 39) f, generate_series(1, 148) m;
INSERT INTO tasks (id, org_id, title, status, assigned_to, due_date) SELECT pg_temp.id('0004', n), 'a338aaaa-0000-0000-0000-000000000000', 'Task ' || n, (CASE WHEN n % 2 = 0 THEN 'done' ELSE 'todo' END)::task_status, pg_temp.id('0000', n % 148 + 1), current_date + n % 30 FROM generate_series(1, 1500) n;
INSERT INTO tasks (id, org_id, title, status) VALUES (pg_temp.id('0004', 2000), 'a338aaaa-0000-0000-0000-000000000000', 'Shared', 'todo');
INSERT INTO task_assignees (task_id, user_id) VALUES (pg_temp.id('0004', 2000), pg_temp.id('0000', 1));
INSERT INTO nme_modules (id, org_id, title, is_required) SELECT pg_temp.id('0005', n), 'a338aaaa-0000-0000-0000-000000000000', 'Module ' || n, n < 4 FROM generate_series(1, 4) n;
INSERT INTO nme_progress (org_id, member_id, module_id, completed) SELECT 'a338aaaa-0000-0000-0000-000000000000', pg_temp.id('0001', 1), pg_temp.id('0005', n), true FROM unnest(ARRAY[1, 4]) n;
INSERT INTO study_hours (org_id, member_id, hours, session_date) SELECT 'a338aaaa-0000-0000-0000-000000000000', pg_temp.id('0001', m), 1.5, current_date - d FROM generate_series(1, 148) m, unnest(ARRAY[0, 30, 60]) d;
ANALYZE;

-- Person n's to-dos for member m, and how long the slowest of three reads took.
CREATE TEMP TABLE took (n int, ms numeric);
GRANT ALL ON took TO authenticated;
CREATE FUNCTION pg_temp.todos(n int, m int) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb; t timestamptz;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('0000', n), 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  FOR i IN 1..3 LOOP
    t := clock_timestamp();
    v := public.my_todos('a338aaaa-0000-0000-0000-000000000000', pg_temp.id('0001', m), current_date);
    INSERT INTO took VALUES (n, extract(epoch FROM clock_timestamp() - t) * 1000);
  END LOOP;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE TEMP TABLE got AS SELECT pg_temp.todos(1, 1) AS mine, pg_temp.todos(2, 2) AS president, pg_temp.todos(149, 1) AS outsider;

SELECT is((SELECT count(*)::int FROM jsonb_array_elements(mine -> 'tasks') t), (SELECT count(*)::int + 1 FROM tasks WHERE assigned_to = pg_temp.id('0000', 1) AND status = 'todo'), 'tasks given to them, and one they share') FROM got;
SELECT is(mine -> 'forms_left', '2', 'required forms left') FROM got;
SELECT is(mine -> 'nme', '{"done": 1, "total": 3}', 'required modules only') FROM got;
SELECT is((SELECT string_agg(e ->> 'title', ', ') FROM jsonb_array_elements(mine -> 'rsvps') e), 'Event 65, Event 66, Event 67, Event 68, Event 69', 'the next five events without an answer') FROM got;
SELECT is((SELECT string_agg(f ->> 'title', ', ') FROM jsonb_array_elements(mine -> 'event_forms') f), 'Form 40', 'the unsigned form of an event they are going to') FROM got;
SELECT is(mine -> 'study' ->> 'goal', '4', 'the weekly goal') FROM got;
SELECT is((mine -> 'study' ->> 'logged')::numeric, 1.5, 'and only this week''s hours') FROM got;
SELECT is(president -> 'nme', 'null'::jsonb, 'no modules for someone who isn''t a new member') FROM got;
SELECT is(outsider, '{"tasks": [], "forms_left": null, "nme": null, "rsvps": [], "event_forms": [], "obligations": [], "study": null}', 'another chapter''s owner gets nothing') FROM got;
SELECT cmp_ok((SELECT max(ms) FROM took), '<', 1000::numeric, 'every read takes under a second');
SELECT diag('slowest read: ' || (SELECT round(max(ms)) FROM took) || ' ms');
SELECT throws_ok($$SET LOCAL ROLE anon; SELECT my_todos('a338aaaa-0000-0000-0000-000000000000', NULL, current_date)$$, '42501', NULL, 'nobody signed out');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
