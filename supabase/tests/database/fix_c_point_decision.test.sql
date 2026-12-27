-- A point request is decided once, award and decision together (migration 298).
-- People: 1 president, 2 member, 3 suspended president, 4 another chapter's owner.
-- Real connections, so two reviews can arrive at once. Their rows are committed
-- and removed again. Local and CI databases only.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['c298_one', 'c298_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.organizations WHERE id IN ('c298aaaa-0000-0000-0000-000000000000', 'c298bbbb-0000-0000-0000-000000000000');
  DELETE FROM auth.users WHERE email LIKE '%@c298.test';
$$::text AS sql;
SELECT extensions.dblink_exec('c298_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('c298_one', $$
  INSERT INTO auth.users (id, email)
  SELECT ('c2980000-0000-0000-0000-00000000000' || g)::uuid, g || '@c298.test' FROM generate_series(1, 4) g;
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES
    ('c298aaaa-0000-0000-0000-000000000000', 'Review chapter', 'fraternity', 'C298ONE1', 'c298-one'),
    ('c298bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'C298TWO2', 'c298-two');
  INSERT INTO public.org_members (org_id, user_id, role, status) VALUES
    ('c298aaaa-0000-0000-0000-000000000000', 'c2980000-0000-0000-0000-000000000001', 'president', 'active'),
    ('c298aaaa-0000-0000-0000-000000000000', 'c2980000-0000-0000-0000-000000000002', 'general_member', 'active'),
    ('c298aaaa-0000-0000-0000-000000000000', 'c2980000-0000-0000-0000-000000000003', 'president', 'suspended'),
    ('c298bbbb-0000-0000-0000-000000000000', 'c2980000-0000-0000-0000-000000000004', 'owner', 'active');
  INSERT INTO public.member_profiles (id, org_id, full_name, email)
  VALUES ('c2982000-0000-0000-0000-000000000001', 'c298aaaa-0000-0000-0000-000000000000', 'Sam', 'sam@c298.test');
  INSERT INTO public.point_requests (id, org_id, member_id, points_requested, reason)
  SELECT ('c2983000-0000-0000-0000-00000000000' || g)::uuid, 'c298aaaa-0000-0000-0000-000000000000',
    'c2982000-0000-0000-0000-000000000001', 3, 'Helped out' FROM generate_series(1, 2) g;
$$);

-- Sign a connection in as person n.
CREATE FUNCTION pg_temp.sign_in(c text, n int) RETURNS void LANGUAGE sql AS $$
  SELECT extensions.dblink_exec(c, format('SET request.jwt.claims = %L', json_build_object('sub', 'c2980000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')));
  SELECT extensions.dblink_exec(c, 'SET ROLE authenticated');
$$;
CREATE FUNCTION pg_temp.sql_decide(r int, approve boolean) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.decide_point_request(%L, %L, %L, %L)->>%L', 'c298aaaa-0000-0000-0000-000000000000',
    'c2983000-0000-0000-0000-00000000000' || r, approve, 'No proof', 'outcome');
$$;

-- ── Who may decide ───────────────────────────────────────────
-- One line of output per check, which is all the test runner reads.
CREATE FUNCTION pg_temp.refused(n int, who text) RETURNS SETOF text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.sign_in('c298_two', n);
  RETURN NEXT throws_ok(format('SELECT * FROM extensions.dblink(%L, %L) AS t(r text)', 'c298_two', pg_temp.sql_decide(1, true)), '42501', NULL, who);
END;
$$;
SELECT pg_temp.refused(2, 'a member cannot');
SELECT pg_temp.refused(3, 'nor a suspended president');
SELECT pg_temp.refused(4, 'nor another chapter''s owner');

-- ── Approval and denial at the same moment ───────────────────
DO $$ BEGIN PERFORM pg_temp.sign_in('c298_one', 1); PERFORM pg_temp.sign_in('c298_two', 1); END $$;
SELECT extensions.dblink_exec('c298_one', 'BEGIN');
SELECT is((SELECT r FROM extensions.dblink('c298_one', pg_temp.sql_decide(1, true)) AS t(r text)), 'approved', 'the first review approves');
SELECT extensions.dblink_send_query('c298_two', pg_temp.sql_decide(1, false));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('c298_two'), 1, 'the denial waits');
SELECT extensions.dblink_exec('c298_one', 'COMMIT');
SELECT is((SELECT r FROM extensions.dblink_get_result('c298_two') AS t(r text)), 'already_reviewed', 'and changes nothing');
SELECT * FROM extensions.dblink_get_result('c298_two') AS t(r text);
SELECT is((SELECT status FROM point_requests WHERE id = 'c2983000-0000-0000-0000-000000000001'), 'approved', 'one outcome');
SELECT is((SELECT count(*) FROM member_point_entries WHERE request_id = 'c2983000-0000-0000-0000-000000000001'), 1::bigint, 'one award');

-- The other way round: the denial gets there first.
SELECT extensions.dblink_exec('c298_one', 'BEGIN');
SELECT is((SELECT r FROM extensions.dblink('c298_one', pg_temp.sql_decide(2, false)) AS t(r text)), 'denied', 'the first review denies');
SELECT extensions.dblink_send_query('c298_two', pg_temp.sql_decide(2, true));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('c298_two'), 1, 'the approval waits');
SELECT extensions.dblink_exec('c298_one', 'COMMIT');
SELECT is((SELECT r FROM extensions.dblink_get_result('c298_two') AS t(r text)), 'already_reviewed', 'and adds nothing');
SELECT * FROM extensions.dblink_get_result('c298_two') AS t(r text);
SELECT is((SELECT count(*) FROM member_point_entries WHERE request_id = 'c2983000-0000-0000-0000-000000000002'), 0::bigint, 'no award for a denied request');
SELECT throws_ok($$UPDATE point_requests SET status = 'approved' WHERE id = 'c2983000-0000-0000-0000-000000000002'$$, '23514', NULL, 'a direct write cannot change a decision either');

SELECT extensions.dblink_exec('c298_one', 'RESET ROLE');
SELECT extensions.dblink_exec('c298_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM organizations WHERE id = 'c298aaaa-0000-0000-0000-000000000000'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['c298_one', 'c298_two']) AS c;

SELECT * FROM finish();
ROLLBACK;
