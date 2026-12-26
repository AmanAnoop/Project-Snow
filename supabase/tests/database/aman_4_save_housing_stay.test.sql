-- A room assignment is saved in one locked step (migration 289). Run with: supabase test db
-- People: 1 treasurer, 2 member, 3 suspended treasurer, 4 another chapter's owner.
-- Roster: 5 Alex (left room 101 yesterday), 6 Blake, 7 Casey.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2890000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p289-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a289aaaa-0000-0000-0000-000000000000', 'Moves chapter', 'fraternity', 'A289ONE1', 'a289-one'),
  ('a289bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A289TWO2', 'a289-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a289aaaa-0000-0000-0000-000000000000', 'a2890000-0000-0000-0000-000000000001', 'treasurer', 'active'),
  ('a289aaaa-0000-0000-0000-000000000000', 'a2890000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a289aaaa-0000-0000-0000-000000000000', 'a2890000-0000-0000-0000-000000000003', 'treasurer', 'suspended'),
  ('a289bbbb-0000-0000-0000-000000000000', 'a2890000-0000-0000-0000-000000000004', 'owner', 'active');
INSERT INTO member_profiles (id, org_id, full_name, email)
SELECT ('a2892000-0000-0000-0000-00000000000' || n)::uuid, 'a289aaaa-0000-0000-0000-000000000000', name, name || '@p289.test'
FROM (VALUES (5, 'Alex'), (6, 'Blake'), (7, 'Casey')) AS p(n, name);
INSERT INTO housing_rooms (id, org_id, room_number, capacity, monthly_rent) VALUES
  ('a2894000-0000-0000-0000-000000000001', 'a289aaaa-0000-0000-0000-000000000000', '101', 1, 500),
  ('a2894000-0000-0000-0000-000000000002', 'a289aaaa-0000-0000-0000-000000000000', '102', 1, 650);
INSERT INTO housing_assignments (id, room_id, member_id, move_in, move_out) VALUES
  ('a2896000-0000-0000-0000-000000000001', 'a2894000-0000-0000-0000-000000000001', 'a2892000-0000-0000-0000-000000000005', '2027-01-01', '2027-03-15');

-- Person n puts roster member m in room r from March 16. p_from and p_to are the
-- rents they saw (null for no move). Returns 'saved' or why not.
CREATE FUNCTION pg_temp.place(n int, m int, r int, p_from numeric, p_to numeric, p_out date DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a2890000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  PERFORM public.save_housing_stay('a289aaaa-0000-0000-0000-000000000000',
    jsonb_build_object('room_id', 'a2894000-0000-0000-0000-00000000000' || r, 'member_id', 'a2892000-0000-0000-0000-00000000000' || m,
      'move_in', '2027-03-16', 'move_out', p_out, 'rent_amount', NULL, 'rent_period', 'monthly'),
    jsonb_build_object('rent_amount', NULL, 'rent_period', 'monthly', 'room_rent', p_to, 'moved_from',
      CASE WHEN p_from IS NOT NULL THEN jsonb_build_object('move_out', '2027-03-15', 'rent_amount', NULL, 'rent_period', 'monthly', 'room_rent', p_from) END));
  RETURN 'saved';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN SQLSTATE || CASE WHEN SQLSTATE = 'PT409' THEN ' ' || v_detail ELSE '' END;
END;
$$;

SET LOCAL ROLE authenticated;
-- ── The rent that was agreed to ──────────────────────────────
SELECT is(pg_temp.place(1, 5, 2, 500, 600), 'PT409 rent_changed', 'the new rent is not what was agreed to');
SELECT is(pg_temp.place(1, 5, 2, 450, 650), 'PT409 rent_changed', 'nor is the old one');
SELECT is(pg_temp.place(1, 5, 2, NULL, 650), 'PT409 rent_changed', 'a move is not saved as if it were not one');
-- A refused save also undoes the sign-in made inside it, so sign in again to look.
SELECT set_config('request.jwt.claims', '{"sub":"a2890000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM housing_assignments), 1::bigint, 'nothing was saved');

-- ── Who may save ─────────────────────────────────────────────
SELECT is(pg_temp.place(2, 6, 2, NULL, 650), '42501', 'a member cannot');
SELECT is(pg_temp.place(3, 6, 2, NULL, 650), '42501', 'nor a suspended treasurer');
SELECT is(pg_temp.place(4, 6, 2, NULL, 650), 'P0002', 'nor another chapter''s owner, who is told nothing');
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$SELECT save_housing_stay('a289aaaa-0000-0000-0000-000000000000', '{}')$$, '42501', NULL, 'nor a signed-out person');
SET LOCAL ROLE authenticated;

-- ── Saving ───────────────────────────────────────────────────
SELECT is(pg_temp.place(1, 5, 2, 500, 650), 'saved', 'the treasurer saves the move at the rents they saw');
SELECT is(pg_temp.place(1, 6, 2, NULL, 650), 'PT409 conflict', 'the room is now full');
SELECT is(pg_temp.place(1, 5, 1, NULL, 500), 'PT409 conflict', 'and Alex cannot have two rooms');
SELECT is(pg_temp.place(1, 6, 1, NULL, 500), 'saved', 'someone who was not in a room needs no old rent');

-- Changing a stay changes only what was sent.
SELECT lives_ok($$SELECT save_housing_stay('a289aaaa-0000-0000-0000-000000000000',
  jsonb_build_object('id', (SELECT id FROM housing_assignments WHERE member_id = 'a2892000-0000-0000-0000-000000000006'), 'move_out', '2027-05-31', 'rent_due_day', 5))$$, 'the treasurer sets a move-out date');
SELECT results_eq($$SELECT move_in, move_out, rent_amount, rent_period, rent_due_day FROM housing_assignments WHERE member_id = 'a2892000-0000-0000-0000-000000000006'$$,
  $$VALUES ('2027-03-16'::date, '2027-05-31'::date, NULL::numeric, 'monthly', 5)$$, 'and nothing else moved');
SELECT throws_ok($$SELECT save_housing_stay('a289aaaa-0000-0000-0000-000000000000', '{"id":"a2896000-0000-0000-0000-000000000001","move_out":"2027-04-01"}')$$,
  'PT409', NULL, 'a longer stay cannot run into the next person''s or their own next room');

-- ── Two officers at once, and a price change ─────────────────
-- Real connections. Their rows are committed and removed again. Local and CI databases only.
RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a289_one', 'a289_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$DELETE FROM public.organizations WHERE id = 'a289cccc-0000-0000-0000-000000000000';$$::text AS sql;
SELECT extensions.dblink_exec('a289_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a289_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a289cccc-0000-0000-0000-000000000000', 'Two officers', 'fraternity', 'A289TWOF', 'a289-two-officers');
  INSERT INTO public.member_profiles (id, org_id, full_name, email) VALUES
    ('a2892000-0000-0000-0000-000000000011', 'a289cccc-0000-0000-0000-000000000000', 'Drew', 'drew@p289.test'), ('a2892000-0000-0000-0000-000000000012', 'a289cccc-0000-0000-0000-000000000000', 'Emery', 'emery@p289.test');
  INSERT INTO public.housing_rooms (id, org_id, room_number, capacity, monthly_rent) VALUES
    ('a2894000-0000-0000-0000-000000000011', 'a289cccc-0000-0000-0000-000000000000', '11', 1, 500), ('a2894000-0000-0000-0000-000000000012', 'a289cccc-0000-0000-0000-000000000000', '12', 1, 650);
$$);
CREATE FUNCTION pg_temp.sql_place(m int, r int, p_rent numeric) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.save_housing_stay(%L, %L, %L)::text', 'a289cccc-0000-0000-0000-000000000000',
    jsonb_build_object('room_id', 'a2894000-0000-0000-0000-0000000000' || r, 'member_id', 'a2892000-0000-0000-0000-0000000000' || m, 'move_in', '2027-03-16', 'rent_amount', NULL, 'rent_period', 'monthly'),
    jsonb_build_object('rent_amount', NULL, 'rent_period', 'monthly', 'room_rent', p_rent, 'moved_from', NULL));
$$;
-- Both officers want the last bed in room 11.
SELECT extensions.dblink_exec('a289_one', 'BEGIN');
SELECT isnt((SELECT r FROM extensions.dblink('a289_one', pg_temp.sql_place(11, 11, 500)) AS t(r text)), NULL, 'the first officer gives Drew the last bed');
SELECT extensions.dblink_send_query('a289_two', pg_temp.sql_place(12, 11, 500));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a289_two'), 1, 'the second officer''s save waits');
SELECT extensions.dblink_exec('a289_one', 'COMMIT');
SELECT throws_ok($$SELECT * FROM extensions.dblink_get_result('a289_two') AS t(r text)$$, 'PT409', NULL, 'and is told the room is full');
SELECT * FROM extensions.dblink_get_result('a289_two', false) AS t(r text);
SELECT is((SELECT count(*) FROM housing_assignments WHERE room_id = 'a2894000-0000-0000-0000-000000000011'), 1::bigint, 'one person has the bed');
-- Someone changes room 12's price while Emery's move into it is being saved.
SELECT extensions.dblink_exec('a289_one', 'BEGIN');
SELECT extensions.dblink_exec('a289_one', $$UPDATE public.housing_rooms SET monthly_rent = 800 WHERE id = 'a2894000-0000-0000-0000-000000000012'$$);
SELECT extensions.dblink_send_query('a289_two', pg_temp.sql_place(12, 12, 650));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a289_two'), 1, 'the save waits for the new price');
SELECT extensions.dblink_exec('a289_one', 'COMMIT');
SELECT throws_ok($$SELECT * FROM extensions.dblink_get_result('a289_two') AS t(r text)$$, 'PT409', NULL, 'and refuses the old one');
SELECT * FROM extensions.dblink_get_result('a289_two', false) AS t(r text);
SELECT is((SELECT count(*) FROM housing_assignments WHERE room_id = 'a2894000-0000-0000-0000-000000000012'), 0::bigint, 'so nobody moved in at a rent the officer did not see');
SELECT extensions.dblink_exec('a289_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM organizations WHERE id = 'a289cccc-0000-0000-0000-000000000000'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a289_one', 'a289_two']) AS c;

SELECT * FROM finish();
ROLLBACK;
