-- A member appeals their own case without seeing it, and someone who took no part answers (migration 337). Run with: supabase test db
-- People: 1 the member, 2 the standards chair who decides, 3 the president, 4 another member, 5 the vice president on the panel,
-- 6 an advisor the case names, 7 a suspended president, 8 another chapter's president, 9 the owner, who gave out an obligation,
-- 10 a vice president who joins the panel only after the decision.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3370000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p337-' || g || '@test.local' FROM generate_series(1, 10) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a337aaaa-0000-0000-0000-000000000000', 'Alpha', 'fraternity', 'A337ONE1', 'a337-one'), ('a337bbbb-0000-0000-0000-000000000000', 'Beta', 'fraternity', 'A337TWO2', 'a337-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (o || '-0000-0000-0000-000000000000')::uuid, ('a3370000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, r, s::member_status
FROM (VALUES (1, 'a337aaaa', 'general_member', 'active'), (2, 'a337aaaa', 'standards_chair', 'active'), (3, 'a337aaaa', 'president', 'active'), (4, 'a337aaaa', 'general_member', 'active'),
  (5, 'a337aaaa', 'vice_president', 'active'), (6, 'a337aaaa', 'advisor', 'active'), (7, 'a337aaaa', 'president', 'suspended'), (8, 'a337bbbb', 'president', 'active'), (9, 'a337aaaa', 'owner', 'active'), (10, 'a337aaaa', 'vice_president', 'active')) AS p(n, o, r, s);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a3371000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, CASE n WHEN 8 THEN 'a337bbbb-0000-0000-0000-000000000000' ELSE 'a337aaaa-0000-0000-0000-000000000000' END::uuid,
  ('a3370000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Person ' || n, 'm' || n || '@p337.test' FROM generate_series(1, 10) n;
INSERT INTO standards_cases (id, org_id, respondent_id, respondent_name, case_type, description, notes, status, panel_member_ids, named_member_ids) VALUES
  ('a3372000-0000-0000-0000-000000000001', 'a337aaaa-0000-0000-0000-000000000000', 'a3371000-0000-0000-0000-000000000001', 'Person 1', 'conduct', 'Private words', 'Private notes', 'open',
   ARRAY['a3371000-0000-0000-0000-000000000005']::uuid[], ARRAY['a3371000-0000-0000-0000-000000000006']::uuid[]);
INSERT INTO sanction_obligations (org_id, case_id, member_id, kind, description, created_by) VALUES
  ('a337aaaa-0000-0000-0000-000000000000', 'a3372000-0000-0000-0000-000000000001', 'a3371000-0000-0000-0000-000000000001', 'other', 'Apology', 'a3370000-0000-0000-0000-000000000009');

CREATE FUNCTION pg_temp.act(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3370000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS v_rows = ROW_COUNT; v := v_rows::text; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.files(n int) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.act(n, 'SELECT file_standards_appeal(''a3372000-0000-0000-0000-000000000001'', ''I was not there'')') $$;
CREATE FUNCTION pg_temp.answers(n int, p text DEFAULT 'upheld') RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.act(n, format('SELECT answer_standards_appeal(%L, %L, ''We looked again'')', (SELECT id FROM public.standards_appeals LIMIT 1), p)) $$;
CREATE FUNCTION pg_temp.status() RETURNS text LANGUAGE sql AS $$ SELECT status || ' by ' || coalesce(right(decided_by::text, 1), 'nobody') FROM public.standards_cases WHERE id = 'a3372000-0000-0000-0000-000000000001' $$;
CREATE FUNCTION pg_temp.move(n int, p text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.act(n, format('UPDATE standards_cases SET status = %L, decided_by = %L WHERE id = ''a3372000-0000-0000-0000-000000000001''', p, 'a3370000-0000-0000-0000-000000000004')) $$;

-- ── Before and after a decision ──────────────────────────────
SELECT is(pg_temp.files(1), 'P0001', 'nothing to appeal before a decision');
SELECT is(pg_temp.act(1, 'SELECT * FROM my_standards_appeals(''a337aaaa-0000-0000-0000-000000000000'')'), '0', 'and nothing is shown');
SELECT is(pg_temp.move(2, 'resolved') || ' ' || pg_temp.status(), '1 resolved by 2', 'the standards chair decides, and is kept as who did, whatever is sent');
SELECT is(pg_temp.act(1, 'SELECT * FROM my_standards_appeals(''a337aaaa-0000-0000-0000-000000000000'')'), '1', 'the member sees there is a decision');
SELECT is(pg_temp.files(n), 'P0002', who || ' can''t appeal it') FROM (VALUES (4, 'another member'), (6, 'someone the case names'), (7, 'a suspended president'), (8, 'another chapter''s president')) AS p(n, who);
SELECT is(pg_temp.files(0), '42501', 'nor someone signed out');
SELECT is(pg_temp.act(1, 'INSERT INTO standards_appeals (org_id, case_id, member_id, body, answer_by) VALUES (''a337aaaa-0000-0000-0000-000000000000'', ''a3372000-0000-0000-0000-000000000001'', ''a3371000-0000-0000-0000-000000000001'', ''x'', current_date)'), '42501', 'only through the function');
SELECT is(pg_temp.files(1), '1', 'the member appeals');
SELECT is(pg_temp.status(), 'appealed by 2', 'and the case shows it');
SELECT is(pg_temp.files(1), 'P0001', 'once');
SELECT is((SELECT answer_by - current_date FROM standards_appeals), 14, 'with two weeks to answer');

-- ── What each person sees ────────────────────────────────────
SELECT is(pg_temp.act(1, 'SELECT 1 FROM standards_cases'), '0', 'the member never sees the case');
SELECT is(pg_temp.act(1, 'SELECT 1 FROM standards_appeals'), '0', 'nor the officers'' record of the appeal');
SELECT is((SELECT string_agg(p.parameter_name::text, ' ' ORDER BY p.ordinal_position) FROM information_schema.parameters p JOIN information_schema.routines r USING (specific_name) WHERE r.routine_name = 'my_standards_appeals' AND p.parameter_mode = 'OUT'),
  'case_id decided_on body filed_at answer_by decision answer answered_at', 'what they get holds nothing from the case');
SELECT is(pg_temp.act(n, 'SELECT 1 FROM standards_appeals'), wanted, who || ' reads ' || wanted) FROM (VALUES (2, 'the standards chair', '1'), (3, 'the president', '1'), (4, 'another member', '0'), (6, 'someone the case names', '0'), (7, 'a suspended president', '0'), (8, 'another chapter''s president', '0'), (0, 'someone signed out', '42501')) AS p(n, who, wanted);
SELECT is(pg_temp.act(4, 'SELECT * FROM my_standards_appeals(''a337aaaa-0000-0000-0000-000000000000'')'), '0', 'another member''s own list is empty');

-- ── Changing the case afterwards changes nothing about who decided ──
SELECT is(pg_temp.act(2, 'UPDATE standards_cases SET panel_member_ids = ARRAY[''a3371000-0000-0000-0000-000000000010'']::uuid[] WHERE id = ''a3372000-0000-0000-0000-000000000001'''), '1', 'the panel is changed after the appeal');
SELECT is(pg_temp.act(2, 'UPDATE standards_cases SET decision_user_ids = ''{}'', decision_member_ids = ''{}'', decided_by = NULL WHERE id = ''a3372000-0000-0000-0000-000000000001'''), '1', 'emptying the record');
SELECT is((SELECT cardinality(decision_user_ids) || ' ' || right(decided_by::text, 1) FROM standards_cases WHERE id = 'a3372000-0000-0000-0000-000000000001'), '3 2', 'does nothing: the chair, the panel and whoever gave out the obligation');
SELECT is(pg_temp.act(9, 'DELETE FROM sanction_obligations'), '1', 'and the obligation is taken off');

-- ── Who answers ──────────────────────────────────────────────
SELECT is(pg_temp.answers(n), '42501', who || ' can''t review it') FROM (VALUES (2, 'whoever decided'), (5, 'the panel that decided, though it was changed since'), (9, 'whoever gave out what it asked for, though it was taken off')) AS p(n, who);
SELECT is(pg_temp.answers(n), 'P0002', who || ' can''t either') FROM (VALUES (1, 'the member'), (4, 'another member'), (6, 'someone the case names'), (7, 'a suspended president'), (8, 'another chapter''s president')) AS p(n, who);
SELECT is(pg_temp.answers(0), '42501', 'nor someone signed out');
SELECT is(pg_temp.move(2, s), 'P0001', 'and the case can''t be moved to ' || s || ' around the appeal') FROM unnest(ARRAY['resolved', 'closed', 'open']) AS s;
SELECT is(pg_temp.answers(3, 'maybe'), 'P0001', 'an answer needs one of the three decisions');
SELECT is(pg_temp.act(10, 'SELECT took_part_in_standards_decision(''a3372000-0000-0000-0000-000000000001'') WHERE NOT took_part_in_standards_decision(''a3372000-0000-0000-0000-000000000001'')'), '1', 'someone added to the panel later took no part');
SELECT is(pg_temp.answers(3, 'changed') || ' ' || pg_temp.status(), '1 resolved by 2', 'the president answers, and the first decision stays the chair''s');
SELECT is((SELECT decision || ' ' || right(reviewer_id::text, 1) FROM standards_appeals), 'changed 3', 'with the reviewer kept');
SELECT is(pg_temp.answers(3, 'upheld'), 'P0001', 'once');
SELECT is(pg_temp.move(2, 'closed') || ' ' || pg_temp.status(), '1 closed by 2', 'after that the case moves on as usual');

-- ── An officer files one for a member who asked in person ────
DELETE FROM standards_appeals;
SELECT is(pg_temp.act(9, 'INSERT INTO sanction_obligations (org_id, case_id, member_id, kind, description, created_by) VALUES (''a337aaaa-0000-0000-0000-000000000000'', ''a3372000-0000-0000-0000-000000000001'', ''a3371000-0000-0000-0000-000000000001'', ''other'', ''Later'', ''a3370000-0000-0000-0000-000000000009'')'), '1', 'something asked for after the decision');
SELECT pg_temp.act(9, 'DELETE FROM sanction_obligations');
SELECT is(pg_temp.files(2), '1', 'the chair files one');
SELECT is((SELECT right(filed_by::text, 1) || right(member_id::text, 1) FROM standards_appeals), '21', 'for the member');
SELECT is(pg_temp.answers(9), '42501', 'whoever asked for it can''t review, though it is gone');
SELECT is(pg_temp.answers(3, 'overturned') || ' ' || pg_temp.status(), '1 closed by 2', 'overturning closes the case');

SELECT * FROM finish();
ROLLBACK;
