-- One source for each money total (migrations 074, 082, 097 and 320), with 148 members, two semesters and 1,184 charges.
-- tests/unit/04-one-source.test.ts makes the same charges and expects the same totals. Run with: supabase test db
-- People: 1 treasurer, 2 a member with charges, 3 suspended treasurer, 4 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a3200000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p320-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a320aaaa-0000-0000-0000-000000000000', 'One source', 'fraternity', 'A320ONE1', 'a320-one'),
  ('a320bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A320TWO2', 'a320-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a320aaaa-0000-0000-0000-000000000000', 'a3200000-0000-0000-0000-000000000001', 'treasurer', 'active'),
  ('a320aaaa-0000-0000-0000-000000000000', 'a3200000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a320aaaa-0000-0000-0000-000000000000', 'a3200000-0000-0000-0000-000000000003', 'treasurer', 'suspended'),
  ('a320bbbb-0000-0000-0000-000000000000', 'a3200000-0000-0000-0000-000000000004', 'owner', 'active');
CREATE TEMP TABLE before AS SELECT * FROM platform_money_totals();
-- Member 1 is person 2.
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, membership_status)
SELECT ('a3201000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, 'a320aaaa-0000-0000-0000-000000000000',
  CASE WHEN i = 1 THEN 'a3200000-0000-0000-0000-000000000002'::uuid END, 'Member ' || i, 'm' || i || '@p320.test', 'active'
FROM generate_series(0, 147) AS i;
INSERT INTO payments (id, org_id, member_id, amount, due_date, created_at, paid_amount, status)
SELECT ('a3202000-0000-0000-0000-' || lpad((i * 8 + s * 4 + k)::text, 12, '0'))::uuid, 'a320aaaa-0000-0000-0000-000000000000',
  ('a3201000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, a, CASE s WHEN 0 THEN '2020-09-15' ELSE '2099-02-15' END::date, '2020-08-20 00:00+00',
  CASE
    WHEN s = 0 AND i % 6 = 0 THEN a WHEN s = 0 AND i % 6 = 1 AND k = 0 THEN 100 WHEN s = 0 AND i % 6 = 2 AND k = 0 THEN 300
    WHEN s = 1 AND i % 6 = 0 THEN CASE k WHEN 3 THEN 25 ELSE a END WHEN s = 1 AND i % 6 = 1 AND k = 1 THEN 20 WHEN s = 1 AND i % 2 = 0 AND k = 0 THEN a
    ELSE 0 END,
  CASE
    WHEN i % 6 = 0 THEN 'paid' WHEN s = 0 AND i % 6 = 1 AND k = 0 THEN 'partial' WHEN s = 0 AND i % 6 = 2 AND k = 0 THEN 'paid'
    WHEN s = 0 AND i % 6 = 3 THEN 'refunded' WHEN s = 0 AND i % 6 = 4 THEN CASE k WHEN 0 THEN 'waived' ELSE 'overdue' END
    WHEN s = 1 AND i % 6 = 1 AND k = 1 THEN 'partial' WHEN s = 1 AND i % 2 = 0 AND k = 0 THEN 'paid'
    ELSE 'pending' END::payment_status
FROM generate_series(0, 147) AS i, generate_series(0, 1) AS s, unnest(ARRAY[250, 50, 30, 20]) WITH ORDINALITY AS c(a, n), LATERAL (SELECT n::integer - 1 AS k) AS x;
INSERT INTO payment_plans (payment_id, installments, installment_amount) SELECT id, 3, 84 FROM payments WHERE org_id = 'a320aaaa-0000-0000-0000-000000000000' AND status = 'partial';
SELECT is((SELECT count(*) FROM payments WHERE org_id = 'a320aaaa-0000-0000-0000-000000000000'), 1184::bigint, 'there are 1,184 charges');

CREATE FUNCTION pg_temp.act_as(n integer) RETURNS text LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN n = 0 THEN '{"role":"service_role"}' ELSE json_build_object('sub', 'a3200000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text END, true);
$$;
CREATE FUNCTION pg_temp.totals() RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', charged::numeric(12,2), collected::numeric(12,2), outstanding::numeric(12,2), overdue_amount::numeric(12,2), overdue_charges, members_owing, members_overdue, unapplied_credit::numeric(12,2), collection_rate)
  FROM public.org_finance_summary('a320aaaa-0000-0000-0000-000000000000');
$$;

SELECT pg_temp.act_as(1);
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.totals(), '88850.00 40250.00 48600.00 18300.00 318 123 98 125.00 45', 'the treasurer reads the totals worked out by hand');
SELECT is((SELECT concat_ws(' ', count(*), sum(charged)::numeric(12,2), sum(outstanding)::numeric(12,2), sum(overdue_amount)::numeric(12,2), sum(overdue_charges), sum(credit_available)::numeric(12,2), sum(paid)::numeric(12,2))
  FROM member_balances WHERE org_id = 'a320aaaa-0000-0000-0000-000000000000'), '148 88850.00 48600.00 18300.00 318 125.00 40375.00', 'the members add up to the chapter');
RESET ROLE;
SELECT pg_temp.act_as(2);
SET LOCAL ROLE authenticated;
-- Fall: 150 + 50 + 30 + 20 still owed. Spring: 250 + 30 + 30 + 20.
SELECT is(pg_temp.totals(), '700.00 120.00 580.00 250.00 4 1 1 0.00 17', 'a member reads their own only');
RESET ROLE;
SELECT pg_temp.act_as(3);
SET LOCAL ROLE authenticated;
SELECT is((SELECT charged FROM org_finance_summary('a320aaaa-0000-0000-0000-000000000000')), 0::numeric, 'a suspended treasurer reads nothing');
RESET ROLE;
SELECT pg_temp.act_as(4);
SET LOCAL ROLE authenticated;
SELECT is((SELECT charged FROM org_finance_summary('a320aaaa-0000-0000-0000-000000000000')), 0::numeric, 'nor does another chapter''s owner');
SELECT throws_ok('SELECT * FROM platform_money_totals()', '42501', NULL, 'and nobody signed in reads the platform''s totals');
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT * FROM platform_money_totals()', '42501', NULL, 'or signed out');
SELECT throws_ok($$SELECT * FROM org_finance_summary('a320aaaa-0000-0000-0000-000000000000')$$, '42501', NULL, 'or a chapter''s');
RESET ROLE;

INSERT INTO payments (org_id, amount, paid_amount, status) VALUES ('a320bbbb-0000-0000-0000-000000000000', 80, 45, 'partial');
INSERT INTO donations (org_id, amount) VALUES ('a320bbbb-0000-0000-0000-000000000000', 12.50);
SELECT pg_temp.act_as(0);
SET LOCAL ROLE service_role;
SELECT is(pg_temp.totals(), '88850.00 40250.00 48600.00 18300.00 318 123 98 125.00 45', 'the server reads the same totals');
RESET ROLE;
GRANT SELECT ON before TO service_role;
SET LOCAL ROLE service_role;
SELECT is((SELECT concat_ws(' ', (n.applied_to_charges - b.applied_to_charges)::numeric(12,2), (n.late_fees_received - b.late_fees_received)::numeric(12,2), (n.donations_received - b.donations_received)::numeric(12,2)) FROM platform_money_totals() n, before b),
  '40420.00 0.00 12.50', 'the platform''s totals cover both chapters, part payments included');
RESET ROLE;

-- ── Late fees: money received, but not part of the charge ────
UPDATE organizations SET stripe_account_id = 'acct_p320' WHERE id = 'a320aaaa-0000-0000-0000-000000000000';
-- One charge in this chapter, $100 with a $25 late fee, paid and refunded through the real steps.
INSERT INTO payments (id, org_id, member_id, amount, late_fee, status, due_date) VALUES ('a3204000-0000-0000-0000-000000000001', 'a320aaaa-0000-0000-0000-000000000000', 'a3201000-0000-0000-0000-000000000000', 100, 25, 'overdue', '2020-09-15');
INSERT INTO payment_checkouts (id, org_id, payment_id, purpose, provider, mode, account_id, amount_cents, late_fee_cents, status, checkout_id)
VALUES ('a3205000-0000-0000-0000-000000000001', 'a320aaaa-0000-0000-0000-000000000000', 'a3204000-0000-0000-0000-000000000001', 'dues', 'stripe', 'test', 'acct_p320', 12500, 2500, 'open', 'cs_p320');
-- What was applied to the charge, the chapter's late fees, and how far the platform's two numbers moved.
CREATE FUNCTION pg_temp.fees() RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', (SELECT paid_amount FROM payments WHERE id = 'a3204000-0000-0000-0000-000000000001')::numeric(12,2),
    org_late_fees_received('a320aaaa-0000-0000-0000-000000000000')::numeric(12,2),
    (n.applied_to_charges - b.applied_to_charges - 40420)::numeric(12,2), (n.late_fees_received - b.late_fees_received)::numeric(12,2))
  FROM platform_money_totals() n, before b;
$$;
CREATE TEMP TABLE refund (id uuid);
SELECT is(pg_temp.fees(), '0.00 0.00 0.00 0.00', 'nothing is received before it is paid');
SELECT record_checkout_payment('a3205000-0000-0000-0000-000000000001', 'cs_p320', 'pi_p320', 12500);
SELECT is(pg_temp.fees(), '100.00 25.00 100.00 25.00', 'paying $125 puts $100 on the charge and $25 in late fees');
INSERT INTO refund SELECT (start_payment_refund('a320aaaa-0000-0000-0000-000000000000', 'a3204000-0000-0000-0000-000000000001', NULL, true, NULL, NULL) ->> 'refund_id')::uuid;
SELECT is(pg_temp.fees(), '100.00 25.00 100.00 25.00', 'a refund on its way changes nothing');
SELECT finish_payment_refund(id, false) FROM refund;
SELECT is(pg_temp.fees(), '100.00 25.00 100.00 25.00', 'nor does one that failed');
UPDATE payment_receipts SET status = 'disputed' WHERE payment_id = 'a3204000-0000-0000-0000-000000000001' AND kind = 'payment';
SELECT is(pg_temp.fees(), '100.00 25.00 100.00 25.00', 'or a dispute, until it is refunded');
UPDATE payment_receipts SET status = 'cleared' WHERE payment_id = 'a3204000-0000-0000-0000-000000000001' AND kind = 'payment';
SELECT finish_payment_refund(id, true, 're_p320') FROM refund;
SELECT is(pg_temp.fees(), '0.00 0.00 0.00 0.00', 'a finished refund takes back both');

CREATE FUNCTION pg_temp.reads(n integer) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM pg_temp.act_as(n);
  SET LOCAL ROLE authenticated;
  BEGIN
    v := public.org_late_fees_received('a320aaaa-0000-0000-0000-000000000000')::integer::text;
  EXCEPTION WHEN OTHERS THEN v := SQLSTATE; END;
  RESET ROLE;
  RETURN v;
END;
$$;
SELECT is(pg_temp.reads(1), '0', 'the treasurer reads the late fees');
SELECT is(pg_temp.reads(n), '42501', who || ' can''t') FROM (VALUES (2, 'a member'), (3, 'a suspended treasurer'), (4, 'another chapter''s owner')) AS p(n, who);
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT org_late_fees_received('a320aaaa-0000-0000-0000-000000000000')$$, '42501', NULL, 'nor can someone signed out');
RESET ROLE;

SELECT col_type_is('public', 'budget_lines', 'synced_amount', 'numeric(12,2)', 'a budget line remembers what the sync wrote');
SELECT col_is_null('public', 'budget_lines', 'synced_amount', 'and is empty until it has');
SELECT col_type_is('public', 'budget_lines', 'actual_typed_at', 'timestamp with time zone', 'and when a person typed the amount');
SELECT col_is_null('public', 'budget_lines', 'actual_typed_at', 'which is empty until someone does');

SELECT * FROM finish();
ROLLBACK;
