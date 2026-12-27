-- Cash and check gifts are recorded in one locked step, inside the campaign's dates (migration 319). Run with: supabase test db
-- People: 1 treasurer, 2 member, 3 suspended treasurer, 4 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- A gift as the server records it.
CREATE FUNCTION pg_temp.cash(p_org text, p_campaign text, p_amount numeric) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT public.record_offline_donation(%L, %L, NULL, %s, %L, NULL, NULL, false)::text', p_org || '-0000-0000-0000-000000000000', p_campaign, p_amount, 'Cash donor');
$$;

-- ── Two gifts at the same moment ─────────────────────────────
-- On real connections, before this file touches the tables itself. Local and CI
-- databases only. Their rows are committed, so they are removed again.
SELECT extensions.dblink_connect(c, format('host=%s port=%s dbname=%s user=postgres password=postgres application_name=%s options=''-c lock_timeout=10s''',
  host(inet_server_addr()), inet_server_port(), current_database(), c)) FROM unnest(ARRAY['a319_one', 'a319_two']) AS c;
CREATE TEMP TABLE cleanup AS SELECT $$ DELETE FROM public.organizations WHERE id = 'a319cccc-0000-0000-0000-000000000000'; $$::text AS sql;
SELECT extensions.dblink_exec('a319_one', sql) FROM cleanup;
SELECT extensions.dblink_exec('a319_one', $$
  INSERT INTO public.organizations (id, name, type, invite_code, join_slug) VALUES ('a319cccc-0000-0000-0000-000000000000', 'At once 319', 'fraternity', 'A319CCC3', 'a319-three');
  INSERT INTO public.philanthropy_campaigns (id, org_id, title, is_active) VALUES ('a3197000-0000-0000-0000-000000000009', 'a319cccc-0000-0000-0000-000000000000', 'At once', true);
$$);
CREATE FUNCTION pg_temp.second(p_sql text, p_what text) RETURNS SETOF text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM extensions.dblink_exec('a319_one', 'BEGIN');
  PERFORM * FROM extensions.dblink('a319_one', pg_temp.cash('a319cccc', 'a3197000-0000-0000-0000-000000000009', 20)) AS t(r text);
  PERFORM extensions.dblink_send_query('a319_two', p_sql);
  PERFORM pg_sleep(0.5);
  RETURN NEXT is(extensions.dblink_is_busy('a319_two'), 1, p_what || ' waits for the first gift');
  PERFORM extensions.dblink_exec('a319_one', 'COMMIT');
  PERFORM * FROM extensions.dblink_get_result('a319_two') AS t(r text);
  PERFORM * FROM extensions.dblink_get_result('a319_two') AS t(r text);
END;
$$;
SELECT pg_temp.second(pg_temp.cash('a319cccc', 'a3197000-0000-0000-0000-000000000009', 5), 'another cash gift');
SELECT is((SELECT raised_amount FROM philanthropy_campaigns WHERE id = 'a3197000-0000-0000-0000-000000000009'), 25::numeric, 'and both are in the total');
SELECT pg_temp.second($$SELECT public.record_card_donation('a319cccc-0000-0000-0000-000000000000', 'a3197000-0000-0000-0000-000000000009', 'acct_p319', 'cs_p319', 'pi_p319', 3000, 'Card donor', NULL, NULL, false)::text$$, 'a card gift');
SELECT is((SELECT raised_amount FROM philanthropy_campaigns WHERE id = 'a3197000-0000-0000-0000-000000000009'), 75::numeric, 'and all four are in the total');
SELECT is((SELECT count(*) FROM donations WHERE org_id = 'a319cccc-0000-0000-0000-000000000000'), 4::bigint, 'with a record for each');
SELECT extensions.dblink_exec('a319_one', sql) FROM cleanup;
SELECT is((SELECT count(*) FROM organizations WHERE id = 'a319cccc-0000-0000-0000-000000000000'), 0::bigint, 'the committed rows are gone');
SELECT extensions.dblink_disconnect(c) FROM unnest(ARRAY['a319_one', 'a319_two']) AS c;

-- ── The campaign's dates, in the chapter's own days ──────────
INSERT INTO auth.users (id, email)
SELECT ('a3190000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p319-' || g || '@test.local' FROM generate_series(1, 4) g;
-- These two zones are 25 hours apart, so their dates always differ.
INSERT INTO organizations (id, name, type, invite_code, join_slug, timezone) VALUES
  ('a319aaaa-0000-0000-0000-000000000000', 'Ahead', 'fraternity', 'A319ONE1', 'a319-one', 'Pacific/Kiritimati'),
  ('a319bbbb-0000-0000-0000-000000000000', 'Behind', 'fraternity', 'A319TWO2', 'a319-two', 'Pacific/Pago_Pago');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a319aaaa-0000-0000-0000-000000000000', 'a3190000-0000-0000-0000-000000000001', 'treasurer', 'active'),
  ('a319aaaa-0000-0000-0000-000000000000', 'a3190000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a319aaaa-0000-0000-0000-000000000000', 'a3190000-0000-0000-0000-000000000003', 'treasurer', 'suspended'),
  ('a319bbbb-0000-0000-0000-000000000000', 'a3190000-0000-0000-0000-000000000004', 'owner', 'active');
INSERT INTO philanthropy_campaigns (id, org_id, title, is_active) VALUES
  ('a3197000-0000-0000-0000-000000000001', 'a319aaaa-0000-0000-0000-000000000000', 'Ahead drive', true),
  ('a3197000-0000-0000-0000-000000000002', 'a319bbbb-0000-0000-0000-000000000000', 'Behind drive', true);
-- What a one-dollar gift to a campaign answers when it runs from one day to another.
CREATE FUNCTION pg_temp.give(p_org text, p_campaign text, p_from date, p_to date) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  UPDATE public.philanthropy_campaigns SET start_date = p_from, end_date = p_to WHERE id = p_campaign::uuid;
  SET LOCAL ROLE service_role;
  EXECUTE pg_temp.cash(p_org, p_campaign, 1) INTO v;
  RESET ROLE;
  RETURN v::jsonb ->> 'status';
END;
$$;
CREATE TEMP TABLE chapter AS
SELECT *, org_today((org || '-0000-0000-0000-000000000000')::uuid) AS today
FROM (VALUES ('a319aaaa', 'a3197000-0000-0000-0000-000000000001', 'ahead'), ('a319bbbb', 'a3197000-0000-0000-0000-000000000002', 'behind')) AS c(org, campaign, name);
SELECT is(pg_temp.give(org, campaign, today, today), 'recorded', name || ': the first and last day are open') FROM chapter;
SELECT is(pg_temp.give(org, campaign, today + 1, today + 9), 'scheduled', name || ': the day before is refused') FROM chapter;
SELECT is(pg_temp.give(org, campaign, today - 9, today - 1), 'ended', name || ': the day after is refused') FROM chapter;
SELECT is(pg_temp.give(org, campaign, NULL, NULL), 'recorded', name || ': a campaign without dates is open') FROM chapter;
UPDATE philanthropy_campaigns SET is_active = false WHERE org_id = 'a319bbbb-0000-0000-0000-000000000000';
SELECT is(pg_temp.give(org, campaign, NULL, NULL), 'ended', 'a campaign closed early is refused') FROM chapter WHERE org = 'a319bbbb';
SELECT is((SELECT string_agg(raised_amount::integer::text, ' ' ORDER BY id) FROM philanthropy_campaigns WHERE org_id IN ('a319aaaa-0000-0000-0000-000000000000', 'a319bbbb-0000-0000-0000-000000000000')), '2 2', 'only the gifts that were taken count');
SELECT is((SELECT count(*) FROM donations WHERE org_id IN ('a319aaaa-0000-0000-0000-000000000000', 'a319bbbb-0000-0000-0000-000000000000')), 4::bigint, 'and only they are recorded');

-- ── What is saved ────────────────────────────────────────────
SET LOCAL ROLE service_role;
SELECT is((record_offline_donation('a319aaaa-0000-0000-0000-000000000000', 'a3197000-0000-0000-0000-000000000001', 'a3190000-0000-0000-0000-000000000001', 10.456, 'Pat Doe', ' pat@test.local ', 'Hi', true) ->> 'raised')::numeric, 12.46, 'an amount is kept to the cent');
SELECT throws_ok($$SELECT record_offline_donation('a319bbbb-0000-0000-0000-000000000000', 'a3197000-0000-0000-0000-000000000001', NULL, 5, NULL, NULL, NULL, false)$$, 'P0001', NULL, 'another chapter''s campaign is refused');
SELECT throws_ok(format('SELECT record_offline_donation(%L, %L, NULL, %s, NULL, NULL, NULL, false)', 'a319aaaa-0000-0000-0000-000000000000', 'a3197000-0000-0000-0000-000000000001', a), 'P0001', NULL, 'an amount of ' || a || ' is refused')
FROM unnest(ARRAY['0', '-5', '0.001', '100000.01', 'NULL', '''NaN''']) AS a;
RESET ROLE;
SELECT is((SELECT donor_name || ' ' || donor_email || ' ' || is_anonymous FROM donations WHERE amount = 10.46), 'Anonymous pat@test.local true', 'an anonymous gift is saved without the name');
SELECT is((SELECT actor_id::text || ' ' || (metadata ->> 'amount') FROM audit_logs WHERE org_id = 'a319aaaa-0000-0000-0000-000000000000' AND actor_id IS NOT NULL), 'a3190000-0000-0000-0000-000000000001 10.46', 'the log says who recorded it');

-- ── Only the server ──────────────────────────────────────────
CREATE FUNCTION pg_temp.can(n integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := 'allowed';
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"anon"}' ELSE json_build_object('sub', 'a3190000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN n = 0 THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    PERFORM public.record_offline_donation('a319aaaa-0000-0000-0000-000000000000', 'a3197000-0000-0000-0000-000000000001', NULL, 500, NULL, NULL, NULL, false);
  EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  RETURN v;
END;
$$;
SELECT is(pg_temp.can(n), '42501', who || ' can''t call it directly')
FROM (VALUES (1, 'a treasurer'), (2, 'a member'), (3, 'a suspended treasurer'), (4, 'another chapter''s owner'), (0, 'a signed-out person')) AS p(n, who);

SELECT * FROM finish();
ROLLBACK;
