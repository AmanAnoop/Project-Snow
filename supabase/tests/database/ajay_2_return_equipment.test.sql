-- Returning team equipment is one step (migration 305). Run with: supabase test db
-- People: 1 equipment manager of both teams, 2 player, 3 suspended equipment manager, 4 the other team's owner, 5 player with an equipment seat.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── The same return from two people at once ──────────────────
-- On real connections, before this file touches the tables itself. Local and CI
-- databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a305_one', 'a305_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.organizations WHERE id = 'a305cccc-0000-0000-0000-000000000000';
  DELETE FROM auth.users WHERE id = 'a3050000-0000-0000-0000-000000000009';
$$::text AS sql;
SELECT extensions.dblink_exec('a305_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a305_one', $$
  INSERT INTO auth.users (id, email) VALUES ('a3050000-0000-0000-0000-000000000009', 'p305-9@test.local');
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a305cccc-0000-0000-0000-000000000000', 'At once 305', 'club_sports', 'A305CCC3', 'a305-three');
  INSERT INTO public.org_members (org_id, user_id, role, status) VALUES ('a305cccc-0000-0000-0000-000000000000', 'a3050000-0000-0000-0000-000000000009', 'equipment_manager', 'active');
  INSERT INTO public.member_profiles (id, org_id, full_name, email) VALUES ('a3052000-0000-0000-0000-000000000009', 'a305cccc-0000-0000-0000-000000000000', 'Nine', 'nine@p305.test');
  INSERT INTO public.sports_equipment (id, org_id, item_name, quantity_total, quantity_available) VALUES ('a3055000-0000-0000-0000-000000000009', 'a305cccc-0000-0000-0000-000000000000', 'Oar', 1, 0);
  INSERT INTO public.sports_equipment_assignments (id, equipment_id, member_id) VALUES ('a3056000-0000-0000-0000-000000000009', 'a3055000-0000-0000-0000-000000000009', 'a3052000-0000-0000-0000-000000000009');
$$);
CREATE TEMP TABLE call AS SELECT $$SELECT public.return_team_equipment('a305cccc-0000-0000-0000-000000000000', '{a3056000-0000-0000-0000-000000000009}')::text$$::text AS sql;
SELECT extensions.dblink_exec(c, $$SET request.jwt.claims = '{"sub":"a3050000-0000-0000-0000-000000000009","role":"authenticated"}'$$) FROM unnest(ARRAY['a305_one', 'a305_two']) AS c;
SELECT extensions.dblink_exec('a305_one', 'BEGIN');
SELECT is((SELECT r::jsonb FROM call, extensions.dblink('a305_one', sql) AS t(r text)), '{"found": 1, "returned": 1}', 'one person returns it');
SELECT extensions.dblink_send_query('a305_two', sql) FROM call;
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a305_two'), 1, 'the other waits');
SELECT extensions.dblink_exec('a305_one', 'COMMIT');
SELECT is((SELECT r::jsonb FROM extensions.dblink_get_result('a305_two') AS t(r text)), '{"found": 1, "returned": 0}', 'and finds it returned');
SELECT * FROM extensions.dblink_get_result('a305_two') AS t(r text);
SELECT is((SELECT quantity_available FROM sports_equipment WHERE id = 'a3055000-0000-0000-0000-000000000009'), 1, 'it is back in stock once');
SELECT extensions.dblink_exec('a305_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM organizations WHERE id = 'a305cccc-0000-0000-0000-000000000000'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a305_one', 'a305_two']) AS c;

-- ── The rule ─────────────────────────────────────────────────
INSERT INTO auth.users (id, email) SELECT ('a3050000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p305-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a305aaaa-0000-0000-0000-000000000000', 'Rowing 305', 'club_sports', 'A305ONE1', 'a305-one'), ('a305bbbb-0000-0000-0000-000000000000', 'Other 305', 'club_sports', 'A305TWO2', 'a305-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT (org || '-0000-0000-0000-000000000000')::uuid, ('a3050000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES ('a305aaaa', 1, 'equipment_manager', 'active'), ('a305bbbb', 1, 'equipment_manager', 'active'), ('a305aaaa', 2, 'player', 'active'), ('a305aaaa', 3, 'equipment_manager', 'suspended'),
  ('a305bbbb', 4, 'owner', 'active'), ('a305aaaa', 5, 'player', 'active')) AS p(org, n, role, status);
INSERT INTO org_positions (id, org_id, key, title) VALUES ('a3053000-0000-0000-0000-000000000005', 'a305aaaa-0000-0000-0000-000000000000', 'p305_seat', 'Equipment seat');
INSERT INTO position_permissions (position_id, permission) VALUES ('a3053000-0000-0000-0000-000000000005', 'manage_equipment');
INSERT INTO org_position_holders (org_id, position_id, user_id) VALUES ('a305aaaa-0000-0000-0000-000000000000', 'a3053000-0000-0000-0000-000000000005', 'a3050000-0000-0000-0000-000000000005');
INSERT INTO member_profiles (id, org_id, full_name, email) VALUES
  ('a3052000-0000-0000-0000-000000000001', 'a305aaaa-0000-0000-0000-000000000000', 'One', 'one@p305.test'), ('a3052000-0000-0000-0000-000000000002', 'a305bbbb-0000-0000-0000-000000000000', 'Two', 'two@p305.test');
INSERT INTO sports_equipment (id, org_id, item_name, quantity_total, quantity_available) VALUES
  ('a3055000-0000-0000-0000-000000000001', 'a305aaaa-0000-0000-0000-000000000000', 'Oar', 5, 2), ('a3055000-0000-0000-0000-000000000002', 'a305aaaa-0000-0000-0000-000000000000', 'Boat', 1, 0), ('a3055000-0000-0000-0000-000000000003', 'a305bbbb-0000-0000-0000-000000000000', 'Net', 1, 0);
-- 1 to 3 are oars, 4 the boat, 5 the other team's net.
INSERT INTO sports_equipment_assignments (id, equipment_id, member_id)
SELECT ('a3056000-0000-0000-0000-00000000000' || n)::uuid, ('a3055000-0000-0000-0000-00000000000' || CASE WHEN n <= 3 THEN 1 ELSE n - 2 END)::uuid, ('a3052000-0000-0000-0000-00000000000' || CASE n WHEN 5 THEN 2 ELSE 1 END)::uuid FROM generate_series(1, 5) n;

CREATE FUNCTION pg_temp.back(n int, p_org text, VARIADIC items int[]) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a3050000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  v := public.return_team_equipment((p_org || '-0000-0000-0000-000000000000')::uuid, ARRAY(SELECT ('a3056000-0000-0000-0000-00000000000' || i)::uuid FROM unnest(items) i));
  RETURN (v ->> 'returned') || ' of ' || (v ->> 'found');
END;
$$;
CREATE FUNCTION pg_temp.stock() RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(item_name || ' ' || quantity_available, ', ' ORDER BY item_name) FROM public.sports_equipment WHERE org_id IN ('a305aaaa-0000-0000-0000-000000000000', 'a305bbbb-0000-0000-0000-000000000000');
$$;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.back(1, 'a305aaaa', 1), '1 of 1', 'an oar comes back');
SELECT is(pg_temp.stock(), 'Boat 0, Net 0, Oar 3', 'and is in stock');
SELECT is(pg_temp.back(1, 'a305aaaa', 1), '0 of 1', 'returning it again does nothing');
SELECT is(pg_temp.stock(), 'Boat 0, Net 0, Oar 3', 'and the stock stays');
SELECT is(pg_temp.back(1, 'a305aaaa', 5), '0 of 0', 'the other team''s net isn''t found from this team, even for someone who manages both');
SELECT is(pg_temp.back(1, 'a305aaaa', 1, 2, 3, 3, 4, 5), '3 of 4', 'several at once: each first return counts, once');
SELECT is(pg_temp.stock(), 'Boat 1, Net 0, Oar 5', 'for the right items');
RESET ROLE;
UPDATE sports_equipment_assignments SET returned_at = NULL;
UPDATE sports_equipment SET quantity_available = 0;
SET LOCAL ROLE authenticated;
SELECT throws_ok(format('SELECT pg_temp.back(%s, %L, 1)', n, 'a305aaaa'), '42501', NULL, format('person %s can''t return equipment', n)) FROM unnest(ARRAY[2, 3, 4]) n;
SELECT is(pg_temp.back(5, 'a305aaaa', 2), '1 of 1', 'someone with an equipment seat can');

-- When the stock can't be saved, the item stays signed out.
RESET ROLE;
CREATE FUNCTION pg_temp.refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no'; END; $$;
CREATE TRIGGER p305_refuse BEFORE UPDATE ON sports_equipment FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse();
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT pg_temp.back(1, 'a305aaaa', 1)$$, 'P0001', 'no', 'a failed stock update fails the return');
SELECT throws_ok($$SELECT pg_temp.back(1, 'a305aaaa', 3, 4)$$, 'P0001', 'no', 'and a return of several');
RESET ROLE;
SELECT is((SELECT count(*) FROM sports_equipment_assignments WHERE returned_at IS NULL AND id IN ('a3056000-0000-0000-0000-000000000001', 'a3056000-0000-0000-0000-000000000003', 'a3056000-0000-0000-0000-000000000004')), 3::bigint, 'nothing is marked returned');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT return_team_equipment('a305aaaa-0000-0000-0000-000000000000', '{}')$$, '42501', NULL, 'nor can someone signed out');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
