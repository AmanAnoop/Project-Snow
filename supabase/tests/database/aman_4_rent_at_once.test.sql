-- Two people working on the same rent at the same moment (migration 296).
-- Run with: supabase test db
-- In a file of its own: it must not hold a lock on payments itself.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- Real connections. Their rows are committed and removed again. Local and CI databases only.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a296_one', 'a296_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$
  DELETE FROM public.payments WHERE org_id = 'a296cccc-0000-0000-0000-000000000000';
  DELETE FROM public.organizations WHERE id = 'a296cccc-0000-0000-0000-000000000000';
$$::text AS sql;
SELECT extensions.dblink_exec('a296_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a296_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a296cccc-0000-0000-0000-000000000000', 'At once', 'fraternity', 'A296CCC3', 'a296-three');
  INSERT INTO public.member_profiles (id, org_id, full_name, email) VALUES ('a2962000-0000-0000-0000-000000000009', 'a296cccc-0000-0000-0000-000000000000', 'Casey', 'casey@p296.test');
  INSERT INTO public.payment_items (id, org_id, title, category, amount) VALUES ('a2965000-0000-0000-0000-000000000009', 'a296cccc-0000-0000-0000-000000000000', 'Housing rent', 'housing', 0);
  INSERT INTO public.housing_rooms (id, org_id, room_number, monthly_rent) VALUES ('a2964000-0000-0000-0000-000000000019', 'a296cccc-0000-0000-0000-000000000000', '19', 500);
  INSERT INTO public.housing_assignments (id, room_id, member_id, move_in) VALUES
    ('a2966000-0000-0000-0000-000000000091', 'a2964000-0000-0000-0000-000000000019', 'a2962000-0000-0000-0000-000000000009', '2027-01-01'),
    ('a2966000-0000-0000-0000-000000000092', 'a2964000-0000-0000-0000-000000000019', 'a2962000-0000-0000-0000-000000000009', '2027-01-01');
  ALTER TABLE public.payments DISABLE TRIGGER payments_hold_rent_months_insert;
  INSERT INTO public.payments (id, org_id, member_id, amount, housing_assignment_id, rent_period, created_at) VALUES
    ('a2967000-0000-0000-0000-000000000091', 'a296cccc-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000009', 500, 'a2966000-0000-0000-0000-000000000091', '2027-03', now() - interval '2 days'),
    ('a2967000-0000-0000-0000-000000000092', 'a296cccc-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000009', 500, 'a2966000-0000-0000-0000-000000000092', '2027-03', now() - interval '1 day');
  ALTER TABLE public.payments ENABLE TRIGGER payments_hold_rent_months_insert;
  INSERT INTO public.housing_rent_months (org_id, member_id, month, payment_id) VALUES
    ('a296cccc-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000009', '2027-03', 'a2967000-0000-0000-0000-000000000091');
$$);
CREATE FUNCTION pg_temp.post_sql(p_period text, p_rent int) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.post_housing_rent(%L, %L, %L)::text', 'a296cccc-0000-0000-0000-000000000000', 'a2965000-0000-0000-0000-000000000009',
    jsonb_build_array(jsonb_build_object('member_id', 'a2962000-0000-0000-0000-000000000009', 'assignment_id', 'a2966000-0000-0000-0000-000000000091',
      'period', p_period, 'months', ARRAY[p_period], 'amount', p_rent, 'due_date', '2027-04-01', 'seen', jsonb_build_object('room_id', 'a2964000-0000-0000-0000-000000000019',
      'move_in', '2027-01-01', 'move_out', NULL, 'rent_amount', NULL, 'rent_period', 'monthly', 'room_rent', p_rent))));
$$;
-- Waits for the second connection's answer and clears it.
CREATE FUNCTION pg_temp.answer_two() RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  SELECT r INTO v FROM extensions.dblink_get_result('a296_two', false) AS t(r text);
  PERFORM * FROM extensions.dblink_get_result('a296_two', false) AS t(r text);
  RETURN v;
END;
$$;

-- One officer deletes a bill for March while the run tries to charge March.
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT extensions.dblink_exec('a296_one', $$DELETE FROM public.payments WHERE id = 'a2967000-0000-0000-0000-000000000091'$$);
SELECT extensions.dblink_send_query('a296_two', pg_temp.post_sql('2027-03', 500));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a296_two'), 1, 'the run waits for the delete');
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two()::jsonb, '{"created": 0, "skipped": 1, "changed": 0}', 'and finds March held by the bill that is left');

-- A price change while the run is posting April.
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT extensions.dblink_exec('a296_one', $$UPDATE public.housing_rooms SET monthly_rent = 800 WHERE id = 'a2964000-0000-0000-0000-000000000019'$$);
SELECT extensions.dblink_send_query('a296_two', pg_temp.post_sql('2027-04', 500));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a296_two'), 1, 'the run waits for the new price');
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two()::jsonb, '{"created": 0, "skipped": 0, "changed": 1}', 'and does not charge the old one');

-- Two runs for the same month.
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT is((SELECT r::jsonb FROM extensions.dblink('a296_one', pg_temp.post_sql('2027-04', 800)) AS t(r text)), '{"created": 1, "skipped": 0, "changed": 0}', 'one officer posts April');
SELECT extensions.dblink_send_query('a296_two', pg_temp.post_sql('2027-04', 800));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a296_two'), 1, 'the other waits');
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two()::jsonb, '{"created": 0, "skipped": 1, "changed": 0}', 'and April is charged once');

-- Both bills for one month deleted at the same moment.
SELECT extensions.dblink_exec('a296_one', $$
  ALTER TABLE public.payments DISABLE TRIGGER payments_hold_rent_months_insert;
  INSERT INTO public.payments (id, org_id, member_id, amount, housing_assignment_id, rent_period, created_at) VALUES
    ('a2967000-0000-0000-0000-000000000093', 'a296cccc-0000-0000-0000-000000000000', 'a2962000-0000-0000-0000-000000000009', 500, 'a2966000-0000-0000-0000-000000000091', '2027-03', now());
  ALTER TABLE public.payments ENABLE TRIGGER payments_hold_rent_months_insert;
$$);
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT extensions.dblink_exec('a296_one', $$DELETE FROM public.payments WHERE id = 'a2967000-0000-0000-0000-000000000093'$$);
SELECT extensions.dblink_send_query('a296_two', $$WITH d AS (DELETE FROM public.payments WHERE id = 'a2967000-0000-0000-0000-000000000092' RETURNING id) SELECT count(*)::text FROM d$$);
SELECT pg_sleep(0.5);
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two(), '1', 'both deletes go through');
SELECT is((SELECT count(*) FROM housing_rent_months WHERE member_id = 'a2962000-0000-0000-0000-000000000009' AND month = '2027-03'), 0::bigint, 'and March is free, with no bill left for it');

-- Someone moves to another room while their rent for May is being posted.
SELECT extensions.dblink_exec('a296_one', $$
  INSERT INTO public.member_profiles (id, org_id, full_name, email) VALUES ('a2962000-0000-0000-0000-000000000008', 'a296cccc-0000-0000-0000-000000000000', 'Drew', 'drew@p296.test');
  INSERT INTO public.housing_rooms (id, org_id, room_number, capacity, monthly_rent) VALUES
    ('a2964000-0000-0000-0000-000000000020', 'a296cccc-0000-0000-0000-000000000000', '20', 2, 500), ('a2964000-0000-0000-0000-000000000021', 'a296cccc-0000-0000-0000-000000000000', '21', 2, 700);
  INSERT INTO public.housing_assignments (id, room_id, member_id, move_in) VALUES
    ('a2966000-0000-0000-0000-000000000081', 'a2964000-0000-0000-0000-000000000020', 'a2962000-0000-0000-0000-000000000008', '2027-01-01');
$$);
CREATE FUNCTION pg_temp.drew(p_stay uuid, p_room text, p_in text, p_rent int) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.post_housing_rent(%L, %L, %L)::text', 'a296cccc-0000-0000-0000-000000000000', 'a2965000-0000-0000-0000-000000000009',
    jsonb_build_array(jsonb_build_object('member_id', 'a2962000-0000-0000-0000-000000000008', 'assignment_id', p_stay, 'period', '2027-05', 'months', ARRAY['2027-05'],
      'amount', p_rent, 'due_date', '2027-05-01', 'seen', jsonb_build_object('room_id', 'a2964000-0000-0000-0000-0000000000' || p_room, 'move_in', p_in, 'move_out', NULL,
      'rent_amount', NULL, 'rent_period', 'monthly', 'room_rent', p_rent))));
$$;
SELECT extensions.dblink_exec('a296_one', 'BEGIN');
SELECT is((SELECT count(*) FROM extensions.dblink('a296_one', $$
  SELECT public.save_housing_stay('a296cccc-0000-0000-0000-000000000000', '{"id": "a2966000-0000-0000-0000-000000000081", "move_out": "2027-04-30"}')::text
$$) AS t(r text)), 1::bigint, 'Drew leaves room 20');
SELECT is((SELECT count(*) FROM extensions.dblink('a296_one', $$
  SELECT public.save_housing_stay('a296cccc-0000-0000-0000-000000000000', '{"room_id": "a2964000-0000-0000-0000-000000000021", "member_id": "a2962000-0000-0000-0000-000000000008", "move_in": "2027-05-01"}')::text
$$) AS t(r text)), 1::bigint, 'for room 21');
SELECT extensions.dblink_send_query('a296_two', pg_temp.drew('a2966000-0000-0000-0000-000000000081', '20', '2027-01-01', 500));
SELECT pg_sleep(0.5);
SELECT is(extensions.dblink_is_busy('a296_two'), 1, 'the run waits for the move');
SELECT extensions.dblink_exec('a296_one', 'COMMIT');
SELECT is(pg_temp.answer_two()::jsonb, '{"created": 0, "skipped": 0, "changed": 1}', 'and does not charge May for the old room');
SELECT is((SELECT r::jsonb FROM extensions.dblink('a296_one', (SELECT pg_temp.drew(id, '21', '2027-05-01', 700) FROM housing_assignments
  WHERE member_id = 'a2962000-0000-0000-0000-000000000008' AND move_in = '2027-05-01')) AS t(r text)), '{"created": 1, "skipped": 0, "changed": 0}', 'May is charged once, for the new one');

SELECT extensions.dblink_exec('a296_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM organizations WHERE id = 'a296cccc-0000-0000-0000-000000000000'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a296_one', 'a296_two']) AS c;

SELECT * FROM finish();
ROLLBACK;
