-- Issuing equipment (migration 332). People: 1 captain, 2 member, 3 suspended
-- captain, 4 another team's owner. Real connections, so two issues can arrive
-- at once; their rows are committed and removed again. Local and CI only.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['c332_one', 'c332_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.organizations WHERE id IN ('c332aaaa-0000-0000-0000-000000000000', 'c332bbbb-0000-0000-0000-000000000000');
  DELETE FROM auth.users WHERE email LIKE '%@c332.test';
$$::text AS sql;
SELECT extensions.dblink_exec('c332_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('c332_one', $$
  INSERT INTO auth.users (id, email)
  SELECT ('c3320000-0000-0000-0000-00000000000' || g)::uuid, g || '@c332.test' FROM generate_series(1, 4) g;
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES
    ('c332aaaa-0000-0000-0000-000000000000', 'Rowing', 'club_sports', 'C332ONE1', 'c332-one'),
    ('c332bbbb-0000-0000-0000-000000000000', 'Sailing', 'club_sports', 'C332TWO2', 'c332-two');
  INSERT INTO public.org_members (org_id, user_id, role, status) VALUES
    ('c332aaaa-0000-0000-0000-000000000000', 'c3320000-0000-0000-0000-000000000001', 'captain', 'active'),
    ('c332aaaa-0000-0000-0000-000000000000', 'c3320000-0000-0000-0000-000000000002', 'general_member', 'active'),
    ('c332aaaa-0000-0000-0000-000000000000', 'c3320000-0000-0000-0000-000000000003', 'captain', 'suspended'),
    ('c332bbbb-0000-0000-0000-000000000000', 'c3320000-0000-0000-0000-000000000004', 'owner', 'active');
  INSERT INTO public.member_profiles (id, org_id, full_name, email) VALUES
    ('c3322000-0000-0000-0000-000000000001', 'c332aaaa-0000-0000-0000-000000000000', 'One', 'one@c332.test'),
    ('c3322000-0000-0000-0000-000000000002', 'c332aaaa-0000-0000-0000-000000000000', 'Two', 'two@c332.test'),
    ('c3322000-0000-0000-0000-000000000009', 'c332bbbb-0000-0000-0000-000000000000', 'Other', 'other@c332.test');
  INSERT INTO public.sports_equipment (id, org_id, item_name, quantity_total, quantity_available)
  VALUES ('c3323000-0000-0000-0000-000000000001', 'c332aaaa-0000-0000-0000-000000000000', 'Last oar', 1, 1);
$$);

CREATE FUNCTION pg_temp.sign_in(c text, n int) RETURNS void LANGUAGE sql AS $$
  SELECT extensions.dblink_exec(c, format('SET request.jwt.claims = %L', json_build_object('sub', 'c3320000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')));
  SELECT extensions.dblink_exec(c, 'SET ROLE authenticated');
$$;
CREATE FUNCTION pg_temp.sql_issue(member int) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.issue_team_equipment(%L, %L, %L)->>%L', 'c332aaaa-0000-0000-0000-000000000000',
    'c3323000-0000-0000-0000-000000000001', 'c3322000-0000-0000-0000-00000000000' || member, 'outcome');
$$;
CREATE FUNCTION pg_temp.refused(n int, who text) RETURNS SETOF text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.sign_in('c332_two', n);
  RETURN NEXT throws_ok(format('SELECT * FROM extensions.dblink(%L, %L) AS t(r text)', 'c332_two', pg_temp.sql_issue(1)), '42501', NULL, who);
END;
$$;
SELECT pg_temp.refused(2, 'a member cannot issue');
SELECT pg_temp.refused(3, 'nor a suspended captain');
SELECT pg_temp.refused(4, 'nor another team''s owner');

DO $$ BEGIN PERFORM pg_temp.sign_in('c332_one', 1); PERFORM pg_temp.sign_in('c332_two', 1); END $$;
SELECT is((SELECT r FROM extensions.dblink('c332_one', pg_temp.sql_issue(9)) AS t(r text)), 'not_on_team', 'not to another team''s person');

-- The last one, twice at once.
SELECT extensions.dblink_exec('c332_one', 'BEGIN');
SELECT is((SELECT r FROM extensions.dblink('c332_one', pg_temp.sql_issue(1)) AS t(r text)), 'issued', 'the first gets it');
SELECT extensions.dblink_send_query('c332_two', pg_temp.sql_issue(2));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('c332_two'), 1, 'the second waits');
SELECT extensions.dblink_exec('c332_one', 'COMMIT');
SELECT is((SELECT r FROM extensions.dblink_get_result('c332_two') AS t(r text)), 'none_left', 'and gets nothing');
SELECT * FROM extensions.dblink_get_result('c332_two') AS t(r text);
SELECT is((SELECT count(*) FROM sports_equipment_assignments WHERE equipment_id = 'c3323000-0000-0000-0000-000000000001'), 1::bigint, 'one issue');
SELECT is((SELECT quantity_available FROM sports_equipment WHERE id = 'c3323000-0000-0000-0000-000000000001'), 0, 'none left');
SELECT throws_ok($$INSERT INTO sports_equipment_assignments (equipment_id, member_id)
  VALUES ('c3323000-0000-0000-0000-000000000001', 'c3322000-0000-0000-0000-000000000009')$$, '42501', NULL,
  'a direct write cannot cross teams either');

SELECT extensions.dblink_exec('c332_one', 'RESET ROLE');
SELECT extensions.dblink_exec('c332_one', sql) FROM cleanup;
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['c332_one', 'c332_two']) AS c;

SELECT * FROM finish();
ROLLBACK;
