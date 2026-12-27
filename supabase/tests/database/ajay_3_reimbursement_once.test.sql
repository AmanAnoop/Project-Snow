-- A reimbursement request sent again is saved once (migration 301). Run with: supabase test db
-- People: 1 (a member of both chapters) and 2 general members, 4 the other chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- The request person n makes in a chapter with a key.
CREATE FUNCTION pg_temp.ask(p_org text, n int, p_key text) RETURNS text LANGUAGE sql AS $$
  SELECT format('INSERT INTO public.reimbursements (org_id, submitted_by, amount, category, description, client_key) VALUES (%L, %L, 20, %L, %L, %L)',
    p_org || '-0000-0000-0000-000000000000', 'a3010000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'Other', 'Tape', p_key);
$$;

-- ── Two tries at the same moment ─────────────────────────────
-- On real connections, before this file touches the table itself. Local and CI
-- databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a301_one', 'a301_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.reimbursements WHERE org_id = 'a301cccc-0000-0000-0000-000000000000';
  DELETE FROM public.organizations WHERE id = 'a301cccc-0000-0000-0000-000000000000';
  DELETE FROM auth.users WHERE id = 'a3010000-0000-0000-0000-000000000009';
$$::text AS sql;
SELECT extensions.dblink_exec('a301_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a301_one', $$
  INSERT INTO auth.users (id, email) VALUES ('a3010000-0000-0000-0000-000000000009', 'p301-9@test.local');
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a301cccc-0000-0000-0000-000000000000', 'At once 301', 'fraternity', 'A301CCC3', 'a301-three');
$$);
SELECT extensions.dblink_exec('a301_one', 'BEGIN');
SELECT extensions.dblink_exec('a301_one', pg_temp.ask('a301cccc', 9, 'a3017000-0000-0000-0000-000000000001'));
SELECT extensions.dblink_send_query('a301_two', pg_temp.ask('a301cccc', 9, 'a3017000-0000-0000-0000-000000000001'));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a301_two'), 1, 'the second try waits for the first');
SELECT extensions.dblink_exec('a301_one', 'COMMIT');
SELECT * FROM extensions.dblink_get_result('a301_two', false) AS t(r text);
SELECT * FROM extensions.dblink_get_result('a301_two', false) AS t(r text);
SELECT is((SELECT count(*) FROM reimbursements WHERE org_id = 'a301cccc-0000-0000-0000-000000000000'), 1::bigint, 'and one request is saved');
SELECT extensions.dblink_exec('a301_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM organizations WHERE id = 'a301cccc-0000-0000-0000-000000000000'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a301_one', 'a301_two']) AS c;

-- ── The rule ─────────────────────────────────────────────────
INSERT INTO auth.users (id, email)
SELECT ('a3010000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p301-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a301aaaa-0000-0000-0000-000000000000', 'Chapter 301', 'fraternity', 'A301ONE1', 'a301-one'),
  ('a301bbbb-0000-0000-0000-000000000000', 'Other 301', 'fraternity', 'A301TWO2', 'a301-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a301aaaa-0000-0000-0000-000000000000', 'a3010000-0000-0000-0000-000000000001', 'general_member', 'active'),
  ('a301bbbb-0000-0000-0000-000000000000', 'a3010000-0000-0000-0000-000000000001', 'general_member', 'active'),
  ('a301aaaa-0000-0000-0000-000000000000', 'a3010000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a301bbbb-0000-0000-0000-000000000000', 'a3010000-0000-0000-0000-000000000004', 'owner', 'active');
CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a3010000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
$$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.sign_in(1);
SELECT lives_ok(pg_temp.ask('a301aaaa', 1, 'a3017000-0000-0000-0000-000000000001'), 'a member asks for money back');
SELECT throws_ok(pg_temp.ask('a301aaaa', 1, 'a3017000-0000-0000-0000-000000000001'), '23505', NULL, 'the same request again is refused');
SELECT is((SELECT count(*) FROM reimbursements WHERE org_id = 'a301aaaa-0000-0000-0000-000000000000'), 1::bigint, 'so there is one');
SELECT lives_ok(pg_temp.ask('a301aaaa', 1, 'a3017000-0000-0000-0000-000000000002'), 'a new request with its own key is fine');
SELECT lives_ok(pg_temp.ask('a301bbbb', 1, 'a3017000-0000-0000-0000-000000000001'), 'and a key only counts within one chapter');
SELECT lives_ok(pg_temp.ask('a301aaaa', 1, NULL), 'a request without a key still works');
SELECT lives_ok(pg_temp.ask('a301aaaa', 1, NULL), 'more than once, as before');
UPDATE reimbursements SET client_key = 'a3017000-0000-0000-0000-000000000009', description = 'Duct tape'
WHERE client_key = 'a3017000-0000-0000-0000-000000000001' AND org_id = 'a301aaaa-0000-0000-0000-000000000000';
SELECT is((SELECT description FROM reimbursements WHERE client_key = 'a3017000-0000-0000-0000-000000000001' AND org_id = 'a301aaaa-0000-0000-0000-000000000000'),
  'Duct tape', 'the key stays when a request is edited');

SELECT pg_temp.sign_in(2);
SELECT lives_ok(pg_temp.ask('a301aaaa', 2, 'a3017000-0000-0000-0000-000000000001'), 'nobody is blocked by someone else''s key');
SELECT throws_ok(pg_temp.ask('a301aaaa', 1, 'a3017000-0000-0000-0000-000000000003'), '42501', NULL, 'or asks in someone else''s name');
SELECT pg_temp.sign_in(4);
SELECT throws_ok(pg_temp.ask('a301aaaa', 4, 'a3017000-0000-0000-0000-000000000004'), '42501', NULL, 'another chapter''s owner can''t ask here');
SELECT is((SELECT count(*) FROM reimbursements WHERE org_id = 'a301aaaa-0000-0000-0000-000000000000'), 0::bigint, 'or see any');

RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SELECT * FROM finish();
ROLLBACK;
