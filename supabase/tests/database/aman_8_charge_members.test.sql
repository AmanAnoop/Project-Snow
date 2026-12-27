-- Charging every member once (migration 370). Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- ── Two phones at the same moment ────────────────────────────
-- On real connections. Local and CI databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a370_one', 'a370_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$ DELETE FROM public.organizations WHERE id = 'a370cccc-0000-0000-0000-000000000000'; DELETE FROM auth.users WHERE id = 'a3700000-0000-0000-0000-000000000009'; $$::text AS sql;
SELECT extensions.dblink_exec('a370_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a370_one', $$
  INSERT INTO auth.users (id, email) VALUES ('a3700000-0000-0000-0000-000000000009', 'p370-9@test.local');
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a370cccc-0000-0000-0000-000000000000', 'Race 370', 'fraternity', 'A370RACE', 'a370-race');
  INSERT INTO public.org_members (org_id, user_id, role, status) VALUES ('a370cccc-0000-0000-0000-000000000000', 'a3700000-0000-0000-0000-000000000009', 'treasurer', 'active');
  INSERT INTO public.member_profiles (org_id, full_name, email) VALUES ('a370cccc-0000-0000-0000-000000000000', 'Ben', 'ben@p370.test'), ('a370cccc-0000-0000-0000-000000000000', 'Cal', 'cal@p370.test');
$$);
SELECT extensions.dblink_exec(c, $$SET request.jwt.claims = '{"sub":"a3700000-0000-0000-0000-000000000009","role":"authenticated"}'; SET ROLE authenticated$$) FROM unnest(ARRAY['a370_one', 'a370_two']) AS c;
-- The charge a phone sends: its own key, and the charge it said yes to, if any.
CREATE FUNCTION pg_temp.phone(k int, p_after int DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT concat_ws('' '', r ->> ''result'', right(r ->> ''item_id'', 1)) FROM public.charge_members(%L, ''a370cccc-0000-0000-0000-000000000000'', ''Fall dues'', 300, ''dues'', p_again_after => %L) r',
    'a3705000-0000-0000-0000-00000000000' || k, 'a3705000-0000-0000-0000-00000000000' || p_after) $$;
CREATE FUNCTION pg_temp.both(a text, b text, OUT first text, OUT waited int, OUT second text) LANGUAGE plpgsql AS $$
BEGIN
  PERFORM extensions.dblink_exec('a370_one', 'BEGIN');
  SELECT t INTO first FROM extensions.dblink('a370_one', a) AS r(t text);
  PERFORM extensions.dblink_send_query('a370_two', b);
  -- Up to five seconds for the second to reach the lock.
  FOR i IN 1..50 LOOP
    PERFORM pg_stat_clear_snapshot();
    EXIT WHEN EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = 'a370_two' AND wait_event_type = 'Lock');
    PERFORM pg_sleep(0.1);
  END LOOP;
  waited := extensions.dblink_is_busy('a370_two');
  PERFORM extensions.dblink_exec('a370_one', 'COMMIT');
  SELECT t INTO second FROM extensions.dblink_get_result('a370_two') AS r(t text);
  -- Reads the end of the answer, so the connection can be used again.
  PERFORM * FROM extensions.dblink_get_result('a370_two') AS r(t text);
END;
$$;
SELECT is((SELECT concat_ws(', ', first, waited, second) FROM pg_temp.both(pg_temp.phone(1), pg_temp.phone(2))), 'charged, 1, just_charged 1', 'the second phone waits, then is told about the first one''s charge');
SELECT is((SELECT count(*)::int FROM payments WHERE org_id = 'a370cccc-0000-0000-0000-000000000000'), 2, 'each member is charged once');
SELECT is((SELECT concat_ws(', ', first, waited, second) FROM pg_temp.both(pg_temp.phone(3, 1), pg_temp.phone(4, 1))), 'charged, 1, just_charged 3', 'both say again: one charges, the other is asked about the new one');
SELECT is((SELECT count(*)::int FROM payments WHERE org_id = 'a370cccc-0000-0000-0000-000000000000'), 4, 'so each member has the two that were meant');
SELECT is((SELECT concat_ws(', ', first, waited, second) FROM pg_temp.both(pg_temp.phone(5, 3), pg_temp.phone(5, 3))), 'charged, 1, repeated', 'the same form twice at once is one charge');
SELECT is((SELECT count(*)::int FROM payments WHERE org_id = 'a370cccc-0000-0000-0000-000000000000'), 6, 'and charges nobody twice');
SELECT extensions.dblink_exec('a370_one', 'RESET ROLE; RESET request.jwt.claims');
SELECT extensions.dblink_exec('a370_one', sql) FROM cleanup;
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a370_one', 'a370_two']) AS c;

-- ── One person at a time ─────────────────────────────────────
-- 1 treasurer, 2 plain member, 3 suspended treasurer, 4 another chapter's treasurer, 5 invited treasurer. 0 signed out.
INSERT INTO auth.users (id, email) SELECT ('a3700000-0000-0000-0000-00000000000' || g)::uuid, 'p370-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a370aaaa-0000-0000-0000-000000000000', 'Chapter 370', 'fraternity', 'A370ONE1', 'a370-one'), ('a370bbbb-0000-0000-0000-000000000000', 'Other 370', 'fraternity', 'A370TWO2', 'a370-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 4 THEN 'a370bbbb-0000-0000-0000-000000000000' ELSE 'a370aaaa-0000-0000-0000-000000000000' END::uuid, ('a3700000-0000-0000-0000-00000000000' || n)::uuid, role, status::member_status
FROM (VALUES (1, 'treasurer', 'active'), (2, 'general_member', 'active'), (3, 'treasurer', 'suspended'), (4, 'treasurer', 'active'), (5, 'treasurer', 'pending_invite')) AS p(n, role, status);
INSERT INTO member_profiles (org_id, full_name, email, membership_status)
SELECT 'a370aaaa-0000-0000-0000-000000000000', name, name || '@p370.test', status::member_status FROM (VALUES ('ana', 'active'), ('new', 'new_member'), ('old', 'alumni')) v(name, status);
CREATE FUNCTION pg_temp.charge(n int, k int, p_more text DEFAULT '', p_amount numeric DEFAULT 50) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3700000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE format('SELECT concat_ws('' '', r ->> ''result'', r ->> ''members'', right(r ->> ''item_id'', 1)) FROM public.charge_members(%L, ''a370aaaa-0000-0000-0000-000000000000'', ''Jackets'', %s, ''merchandise''%s) r',
      'a3706000-0000-0000-0000-00000000000' || k, p_amount, p_more) INTO v;
  EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END;
$$;
SELECT is(pg_temp.charge(n, 1), '42501', who || ' can''t charge') FROM (VALUES (2, 'a plain member'), (3, 'a suspended treasurer'), (4, 'another chapter''s treasurer'), (5, 'an invited treasurer'), (0, 'someone signed out')) v(n, who);
SELECT is(pg_temp.charge(1, 1, ', p_expected_count => 3'), 'count_changed 2', 'another count than the one shown charges nobody');
SELECT is((SELECT count(*)::int FROM payment_items WHERE org_id = 'a370aaaa-0000-0000-0000-000000000000'), 0, 'so far there is no charge');
SELECT is(pg_temp.charge(1, 1, ', p_expected_count => 2, p_late_fee => 5, p_due_date => current_date - 1, p_recurring_interval => ''monthly'''), 'charged 2', 'the treasurer charges the two active members');
SELECT is((SELECT string_agg(concat_ws(' ', m.full_name, p.amount, p.paid_amount, p.late_fee), ', ' ORDER BY m.full_name) FROM payments p JOIN member_profiles m ON m.id = p.member_id WHERE p.org_id = 'a370aaaa-0000-0000-0000-000000000000'), 'ana 50.00 0.00 5.00, new 50.00 0.00 5.00', 'each with the amount and the late fee');
SELECT ok((SELECT recurring AND recurring_interval = 'monthly' AND last_recurring_at IS NOT NULL AND category = 'merchandise' FROM payment_items WHERE id = 'a3706000-0000-0000-0000-000000000001'), 'a repeating charge counts this as its first cycle');
SELECT is(pg_temp.charge(1, 1, ', p_expected_count => 9, p_due_date => current_date - 1'), 'repeated 2', 'the same form again answers what it did, whatever the count is now');
SELECT is(pg_temp.charge(1, 1, ', p_due_date => current_date - 1', 60), 'P0001', 'and can''t become another charge');
SELECT is(pg_temp.charge(1, 2, ', p_due_date => current_date - 1'), 'just_charged 1', 'another form with the same charge is asked first');
SELECT is(pg_temp.charge(1, 2), 'charged 2', 'another due date is another charge');
SELECT is(pg_temp.charge(1, 3, ', p_again_after => ''a3706000-0000-0000-0000-000000000001'''), 'just_charged 2', 'yes to one charge isn''t yes to another');
SELECT is(pg_temp.charge(1, 3, ', p_again_after => ''a3706000-0000-0000-0000-000000000002'''), 'charged 2', 'yes to this one charges again');
UPDATE payment_items SET created_at = now() - interval '11 minutes' WHERE org_id = 'a370aaaa-0000-0000-0000-000000000000';
SELECT is(pg_temp.charge(1, 4), 'charged 2', 'later, the same charge isn''t held up');
SELECT is(pg_temp.charge(1, 5, '', 0), '22023', 'an amount is needed');
SELECT * FROM finish();
ROLLBACK;
