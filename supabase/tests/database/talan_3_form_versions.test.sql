-- A signed form keeps saying what the person signed (migration 331). Run with: supabase test db
-- People: 1 secretary, 2 and 3 members, 4 suspended secretary, 5 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── Someone signs while an officer changes the form ──────────
-- On real connections. Local and CI databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a331_one', 'a331_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$ DELETE FROM public.organizations WHERE id = 'a331cccc-0000-0000-0000-000000000000'; $$::text AS sql;
SELECT extensions.dblink_exec('a331_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a331_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a331cccc-0000-0000-0000-000000000000', 'At once 331', 'fraternity', 'A331CCC3', 'a331-three');
  INSERT INTO public.forms (id, org_id, title) VALUES ('a3316000-0000-0000-0000-000000000009', 'a331cccc-0000-0000-0000-000000000000', 'Old words');
$$);
SELECT extensions.dblink_exec('a331_one', 'BEGIN');
SELECT extensions.dblink_exec('a331_one', $$INSERT INTO public.form_responses (form_id, responses, form_version) VALUES ('a3316000-0000-0000-0000-000000000009', '{}', 1)$$);
SELECT extensions.dblink_send_query('a331_two', $$UPDATE public.forms SET title = 'New words' WHERE id = 'a3316000-0000-0000-0000-000000000009'$$);
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a331_two'), 1, 'the change waits for the signature');
SELECT extensions.dblink_exec('a331_one', 'COMMIT');
SELECT * FROM extensions.dblink_get_result('a331_two', false) AS t(r text);
SELECT * FROM extensions.dblink_get_result('a331_two', false) AS t(r text);
SELECT is((SELECT string_agg(version || ' ' || title, ', ' ORDER BY version) FROM form_versions WHERE form_id = 'a3316000-0000-0000-0000-000000000009'), '1 Old words, 2 New words', 'and then makes a new version');
SELECT extensions.dblink_exec('a331_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM form_versions WHERE form_id = 'a3316000-0000-0000-0000-000000000009'), 0::bigint, 'the committed rows are gone, versions too');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a331_one', 'a331_two']) AS c;

INSERT INTO auth.users (id, email)
SELECT ('a3310000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p331-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a331aaaa-0000-0000-0000-000000000000', 'Forms team', 'club_sports', 'A331ONE1', 'a331-one'), ('a331bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A331TWO2', 'a331-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a331aaaa-0000-0000-0000-000000000000', 'a3310000-0000-0000-0000-000000000001', 'secretary', 'active'),
  ('a331aaaa-0000-0000-0000-000000000000', 'a3310000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a331aaaa-0000-0000-0000-000000000000', 'a3310000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a331aaaa-0000-0000-0000-000000000000', 'a3310000-0000-0000-0000-000000000004', 'secretary', 'suspended'),
  ('a331bbbb-0000-0000-0000-000000000000', 'a3310000-0000-0000-0000-000000000005', 'owner', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, forms_completed)
SELECT ('a3311000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'a331aaaa-0000-0000-0000-000000000000', ('a3310000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Person ' || n, 'm' || n || '@p331.test', 1 FROM generate_series(1, 4) n;
INSERT INTO forms (id, org_id, title, type, fields, version) VALUES ('a3316000-0000-0000-0000-000000000001', 'a331aaaa-0000-0000-0000-000000000000', 'Pledge', 'liability', '[{"id":"1","label":"I will not haze"}]', 7);

-- Person n's statement: rows changed, or the refusal's code.
CREATE FUNCTION pg_temp.act(n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_rows int; v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3310000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS v_rows = ROW_COUNT; v := v_rows::text; EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
CREATE FUNCTION pg_temp.edit(p_set text) RETURNS text LANGUAGE sql AS $$ SELECT pg_temp.act(1, 'UPDATE forms SET ' || p_set || ' WHERE id = ''a3316000-0000-0000-0000-000000000001''') $$;
CREATE FUNCTION pg_temp.sign(n int, p_version int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.act(n, format('INSERT INTO form_responses (form_id, member_id, responses, form_version, submitted_at) VALUES (%L, %L, ''{"1": true}'', %s, clock_timestamp())',
    'a3316000-0000-0000-0000-000000000001', 'a3311000-0000-0000-0000-' || lpad(n::text, 12, '0'), coalesce(p_version::text, 'NULL')));
$$;
CREATE FUNCTION pg_temp.versions() RETURNS text LANGUAGE sql AS $$ SELECT string_agg(version || ' ' || title, ', ' ORDER BY version) FROM public.form_versions WHERE form_id = 'a3316000-0000-0000-0000-000000000001' $$;

-- ── Versions ─────────────────────────────────────────────────
SELECT is(pg_temp.versions(), '1 Pledge', 'a new form starts at version 1, whatever is sent');
SELECT is(pg_temp.edit('title = ''Our pledge'', version = 40'), '1', 'before anyone signs, the officer changes it');
SELECT is(pg_temp.versions(), '1 Our pledge', 'in place, and nobody picks the number');
SELECT is(pg_temp.sign(2, 1), '1', 'a member signs what they see');
SELECT is(pg_temp.edit('due_date = ''2027-05-01'', is_required = true'), '1', 'a new due date');
SELECT is(pg_temp.versions(), '1 Our pledge', 'makes no version');
SELECT is(pg_temp.edit('fields = ''[{"id":"1","label":"I will pay $500"}]'''), '1', 'new questions after someone signed');
SELECT is((SELECT string_agg(version || ' ' || (fields -> 0 ->> 'label'), ', ' ORDER BY version) FROM form_versions WHERE form_id = 'a3316000-0000-0000-0000-000000000001'), '1 I will not haze, 2 I will pay $500', 'make a new version, and the signed one stays');
SELECT is((SELECT v.fields -> 0 ->> 'label' FROM form_responses r JOIN form_versions v ON v.form_id = r.form_id AND v.version = r.form_version WHERE r.member_id = 'a3311000-0000-0000-0000-000000000002'), 'I will not haze', 'the member''s answer still points at what they signed');
SELECT is(pg_temp.edit('title = ''Money pledge'''), '1', 'another change before anyone signs version 2');
SELECT is(pg_temp.versions(), '1 Our pledge, 2 Money pledge', 'stays version 2');
SELECT is(pg_temp.sign(3, 1), 'PT409', 'someone with the old form open is asked to reload');
SELECT is(pg_temp.sign(3, NULL), '1', 'an older page that doesn''t say gets the current version');
SELECT is((SELECT form_version FROM form_responses WHERE member_id = 'a3311000-0000-0000-0000-000000000003'), 2, 'which is version 2');
UPDATE form_responses SET form_version = 2, submitted_at = submitted_at WHERE member_id = 'a3311000-0000-0000-0000-000000000002';
SELECT is((SELECT form_version FROM form_responses WHERE member_id = 'a3311000-0000-0000-0000-000000000002'), 1, 'an answer never moves to another version');

-- ── Every edit is a new revision ─────────────────────────────
INSERT INTO forms (id, org_id, title, fields) VALUES ('a3316000-0000-0000-0000-000000000003', 'a331aaaa-0000-0000-0000-000000000000', 'Nobody signed', '[{"id":"1","label":"One"}]');
CREATE TEMP TABLE shown AS SELECT revision FROM forms WHERE id = 'a3316000-0000-0000-0000-000000000003';
CREATE FUNCTION pg_temp.moves(p_set text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE v_before uuid := (SELECT revision FROM public.forms WHERE id = 'a3316000-0000-0000-0000-000000000003');
BEGIN
  PERFORM pg_temp.act(1, 'UPDATE forms SET ' || p_set || ' WHERE id = ''a3316000-0000-0000-0000-000000000003''');
  RETURN v_before <> (SELECT revision FROM public.forms WHERE id = 'a3316000-0000-0000-0000-000000000003');
END;
$$;
SELECT is(pg_temp.moves(s), true, 'a change to ' || s || ' before anyone answers gives a new revision') FROM unnest(ARRAY['title = ''Two''', 'description = ''Read this''', 'type = ''liability''', 'fields = ''[{"id":"1","label":"Two"}]''']) AS s;
SELECT is(pg_temp.moves(s), false, 'but not ' || s) FROM unnest(ARRAY['due_date = ''2027-06-01''', 'title = title', 'revision = gen_random_uuid()']) AS s;
SELECT is((SELECT version FROM forms WHERE id = 'a3316000-0000-0000-0000-000000000003'), 1, 'the version is still the first');
CREATE FUNCTION pg_temp.answer(n int, p_revision uuid) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.act(n, format('INSERT INTO form_responses (form_id, member_id, responses, form_revision) VALUES (%L, %L, ''{}'', %L)', 'a3316000-0000-0000-0000-000000000003', 'a3311000-0000-0000-0000-00000000000' || n, p_revision));
$$;
SELECT is(pg_temp.answer(2, revision), 'PT409', 'a member with the first words open can''t answer') FROM shown;
SELECT throws_ok(format('INSERT INTO form_responses (form_id, responses, form_revision) VALUES (%L, ''{}'', %L)', 'a3316000-0000-0000-0000-000000000003', revision), 'PT409', NULL, 'nor can someone with the shared link, through the server') FROM shown;
SELECT is(pg_temp.answer(2, revision), '1', 'an answer to the current words is saved') FROM forms WHERE id = 'a3316000-0000-0000-0000-000000000003';
SELECT is(pg_temp.moves('title = ''Three'''), true, 'and an edit after that gives a new revision too');
DELETE FROM forms WHERE id = 'a3316000-0000-0000-0000-000000000003';

-- ── Who reads and writes versions ────────────────────────────
SELECT is(pg_temp.act(n, 'SELECT 1 FROM form_versions WHERE form_id = ''a3316000-0000-0000-0000-000000000001'''), wanted, who || ' reads ' || wanted) FROM (VALUES (1, 'the secretary', '2'), (2, 'a member', '2'), (5, 'another chapter''s owner', '0'), (0, 'someone signed out', '42501')) AS p(n, who, wanted);
SELECT is(pg_temp.act(n, stmt), '42501', 'person ' || n || ' can''t write one: ' || left(stmt, 6)) FROM unnest(ARRAY[1, 2]) AS n, unnest(ARRAY['UPDATE form_versions SET title = ''x''', 'DELETE FROM form_versions', 'INSERT INTO form_versions (form_id, version, title, type, fields) VALUES (''a3316000-0000-0000-0000-000000000001'', 9, ''x'', ''x'', ''[]'')']) AS stmt;

-- ── Asking for new signatures ────────────────────────────────
INSERT INTO sports_waivers (org_id, member_id, waiver_type, status, document_url)
SELECT 'a331aaaa-0000-0000-0000-000000000000', ('a3311000-0000-0000-0000-00000000000' || n)::uuid, 'liability', 'completed', '/forms/a3316000-0000-0000-0000-000000000001/fill' FROM unnest(ARRAY[2, 3]) n;
SELECT is(pg_temp.act(n, 'SELECT request_new_signatures(''a3316000-0000-0000-0000-000000000001'')'), '42501', 'person ' || n || ' can''t call it directly') FROM unnest(ARRAY[0, 1, 2, 4, 5]) AS n;
SET LOCAL ROLE service_role;
SELECT is(request_new_signatures('a3316000-0000-0000-0000-000000000001'), 1, 'only the person who signed the earlier version is asked');
SELECT is(request_new_signatures('a3316000-0000-0000-0000-000000000001'), 0, 'and only once');
RESET ROLE;
CREATE FUNCTION pg_temp.state(n int) RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT string_agg(form_version || CASE WHEN superseded_at IS NULL THEN ' counts' ELSE ' kept' END, ', ' ORDER BY form_version) FROM public.form_responses WHERE member_id = p.id)
    || ' | done ' || p.forms_completed || ' | waiver ' || (SELECT status FROM public.sports_waivers w WHERE w.member_id = p.id)
  FROM public.member_profiles p WHERE p.id = ('a3311000-0000-0000-0000-00000000000' || n)::uuid;
$$;
SELECT is(pg_temp.state(2), '1 kept | done 0 | waiver missing', 'their answer is kept, and they have it to do again');
SELECT is(pg_temp.state(3), '2 counts | done 1 | waiver completed', 'the person who signed the new version is left alone');
SELECT is(pg_temp.sign(2, 2), '1', 'they sign the new version');
SELECT is((SELECT string_agg(form_version || CASE WHEN superseded_at IS NULL THEN ' counts' ELSE ' kept' END, ', ' ORDER BY form_version) FROM form_responses WHERE member_id = 'a3311000-0000-0000-0000-000000000002'), '1 kept, 2 counts', 'and both answers are there');

-- ── A chapter trip's waiver follows the same signature ───────
INSERT INTO forms (id, org_id, title) VALUES ('a3316000-0000-0000-0000-000000000002', 'a331aaaa-0000-0000-0000-000000000000', 'Trip waiver');
INSERT INTO greek_travel_trips (id, org_id, name, start_date, end_date, waiver_form_id) VALUES ('a3317000-0000-0000-0000-000000000001', 'a331aaaa-0000-0000-0000-000000000000', 'Formal', '2027-04-01', '2027-04-03', 'a3316000-0000-0000-0000-000000000002');
INSERT INTO form_responses (form_id, member_id, responses) VALUES ('a3316000-0000-0000-0000-000000000002', 'a3311000-0000-0000-0000-000000000003', '{}');
UPDATE forms SET title = 'New trip waiver' WHERE id = 'a3316000-0000-0000-0000-000000000002';
INSERT INTO greek_trip_rsvps (trip_id, member_id, status) VALUES ('a3317000-0000-0000-0000-000000000001', 'a3311000-0000-0000-0000-000000000003', 'attending');
SELECT request_new_signatures('a3316000-0000-0000-0000-000000000002');
SELECT throws_ok($$UPDATE greek_trip_rsvps SET confirmed_at = now() WHERE member_id = 'a3311000-0000-0000-0000-000000000003'$$, '23514', NULL, 'nobody is confirmed on a signature that has to be given again');
INSERT INTO form_responses (form_id, member_id, responses) VALUES ('a3316000-0000-0000-0000-000000000002', 'a3311000-0000-0000-0000-000000000003', '{}');
SELECT lives_ok($$UPDATE greek_trip_rsvps SET confirmed_at = now() WHERE member_id = 'a3311000-0000-0000-0000-000000000003'$$, 'until they sign the new one');

SELECT * FROM finish();
ROLLBACK;
