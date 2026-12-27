-- Installments as records of their own (migration 361). Run with: supabase test db
-- 1 treasurer, 2 the member on the plan, 3 another member, 4 suspended treasurer, 5 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3610000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p361-' || g || '@test.local' FROM generate_series(1, 5) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a361aaaa-0000-0000-0000-000000000000', 'Chapter 361', 'fraternity', 'A361ONE1', 'a361-one'),
  ('a361bbbb-0000-0000-0000-000000000000', 'Other 361', 'fraternity', 'A361TWO2', 'a361-two');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT CASE WHEN n = 5 THEN 'a361bbbb-0000-0000-0000-000000000000' ELSE 'a361aaaa-0000-0000-0000-000000000000' END::uuid,
  ('a3610000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, role, status::member_status
FROM (VALUES (1, 'treasurer', 'active'), (2, 'general_member', 'active'), (3, 'general_member', 'active'), (4, 'treasurer', 'suspended'), (5, 'owner', 'active')) AS p(n, role, status);
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, membership_status) VALUES
  ('a3611000-0000-0000-0000-000000000002', 'a361aaaa-0000-0000-0000-000000000000', 'a3610000-0000-0000-0000-000000000002', 'Sam', 'sam@p361.test', 'active');
INSERT INTO payments (id, org_id, member_id, amount, status)
SELECT ('a3612000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'a361aaaa-0000-0000-0000-000000000000', 'a3611000-0000-0000-0000-000000000002', 100, 'pending' FROM generate_series(1, 5) g;

CREATE TEMP VIEW compared AS
SELECT p.id, (SELECT coalesce(sum((s ->> 'amount')::numeric), 0) FROM jsonb_array_elements(p.schedule) s) AS before,
  (SELECT coalesce(sum(i.amount), 0) FROM payment_plan_installments i WHERE i.plan_id = p.id) AS after
FROM payment_plans p WHERE p.id::text LIKE 'a3613000%';

-- ── Plans from before: written with nothing copying them ─────
ALTER TABLE payment_plans DISABLE TRIGGER payment_plans_copy_installments;
INSERT INTO payment_plans (id, payment_id, installments, installment_amount, schedule) VALUES
  ('a3613000-0000-0000-0000-000000000001', 'a3612000-0000-0000-0000-000000000001', 3, 33.33,
    '[{"installment":1,"due_date":"2027-01-31","amount":33.33,"status":"pending"},{"installment":2,"due_date":"2027-02-28","amount":33.33,"status":"pending"},{"installment":3,"due_date":"2027-03-31","amount":33.34,"status":"pending"}]'),
  -- More decimals than cents, a paid one, a date with a time, and one with no date.
  ('a3613000-0000-0000-0000-000000000002', 'a3612000-0000-0000-0000-000000000002', 3, 33.33,
    '[{"amount":33.333333,"status":"paid","due_date":"2027-01-31T12:00:00Z"},{"amount":"33.333333","due_date":""},{"amount":33.333334}]'),
  ('a3613000-0000-0000-0000-000000000003', 'a3612000-0000-0000-0000-000000000003', 2, 50, '[]');
ALTER TABLE payment_plans ENABLE TRIGGER payment_plans_copy_installments;
SELECT is((SELECT count(*) FROM payment_plan_installments WHERE plan_id::text LIKE 'a3613000%'), 0::bigint, 'nothing is copied yet');
SELECT copy_plan_installments(id, schedule) FROM payment_plans WHERE id::text LIKE 'a3613000%';
SELECT is(after, before, 'plan ' || right(id::text, 1) || ' has the same total as before') FROM compared;
SELECT is((SELECT string_agg(concat_ws(' ', installment, due_date, amount, status), ', ' ORDER BY installment) FROM payment_plan_installments WHERE plan_id = 'a3613000-0000-0000-0000-000000000002'),
  '1 2027-01-31 33.333333 paid, 2 33.333333 pending, 3 33.333334 pending', 'an older plan keeps its amounts, dates and what was paid');
SELECT copy_plan_installments(id, schedule) FROM payment_plans WHERE id::text LIKE 'a3613000%';
SELECT is((SELECT count(*) FROM payment_plan_installments WHERE plan_id::text LIKE 'a3613000%'), 6::bigint, 'copying twice adds nothing');

-- ── Plans from now on ────────────────────────────────────────
INSERT INTO payment_plans (id, payment_id, installments, installment_amount, schedule) VALUES
  ('a3613000-0000-0000-0000-000000000004', 'a3612000-0000-0000-0000-000000000004', 2, 50, '[{"due_date":"2027-01-01","amount":60},{"due_date":"2027-02-01","amount":40}]');
SELECT is((SELECT string_agg(amount::text, ' ' ORDER BY installment) FROM payment_plan_installments WHERE plan_id = 'a3613000-0000-0000-0000-000000000004'), '60 40', 'a new plan has its installments at once');
UPDATE payment_plans SET schedule = '[{"due_date":"2027-01-01","amount":100}]' WHERE id = 'a3613000-0000-0000-0000-000000000004';
SELECT is((SELECT string_agg(amount::text, ' ' ORDER BY installment) FROM payment_plan_installments WHERE plan_id = 'a3613000-0000-0000-0000-000000000004'), '100', 'a changed plan has only its new ones');
SELECT throws_ok($$INSERT INTO payment_plans (payment_id, installments, installment_amount, schedule) VALUES ('a3612000-0000-0000-0000-000000000005', 1, 50, '[{"due_date":"2027-01-01"}]')$$, '23502', NULL, 'an installment without an amount is refused, with its plan');
SELECT is((SELECT count(*) FROM payment_plans WHERE payment_id = 'a3612000-0000-0000-0000-000000000005'), 0::bigint, 'that plan was not saved');
SELECT is((SELECT count(*) FROM compared WHERE before <> after), 0::bigint, 'every plan''s total still matches');

-- ── Who sees them ────────────────────────────────────────────
CREATE FUNCTION pg_temp.seen(n int) RETURNS bigint LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a3610000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  RETURN (SELECT count(*) FROM public.payment_plan_installments);
END;
$$;
SET LOCAL ROLE authenticated;
SELECT is(pg_temp.seen(n), want::bigint, who) FROM (VALUES (1, 7, 'the treasurer sees them all'), (2, 7, 'the member sees their own'), (3, 0, 'another member sees none'),
  (4, 0, 'a suspended treasurer sees none'), (5, 0, 'another chapter''s owner sees none')) AS v(n, want, who);
SELECT pg_temp.seen(1);
SELECT throws_ok('UPDATE payment_plan_installments SET amount = 0', '42501', NULL, 'nobody changes one directly');
SELECT throws_ok('DELETE FROM payment_plan_installments', '42501', NULL, 'or removes one');
SELECT throws_ok($$SELECT copy_plan_installments('a3613000-0000-0000-0000-000000000001', '[]')$$, '42501', NULL, 'or runs the copy');
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT 1 FROM payment_plan_installments', '42501', NULL, 'a signed-out person sees none');

RESET ROLE;
DELETE FROM payment_plans WHERE id = 'a3613000-0000-0000-0000-000000000001';
SELECT is((SELECT count(*) FROM payment_plan_installments WHERE plan_id = 'a3613000-0000-0000-0000-000000000001'), 0::bigint, 'they go when their plan goes');

SELECT * FROM finish();
ROLLBACK;
