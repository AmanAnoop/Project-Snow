-- Agent 04: money (migrations 221-225). Every check goes straight to the
-- database as the person. Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

-- 1 treasurer, 2 and 3 members, 4 advisor, 5 treasurer of another chapter,
-- 6 suspended treasurer, 7 travel coordinator.
INSERT INTO auth.users (id, email) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'm01@test.local'),
  ('b0000000-0000-0000-0000-000000000002', 'm02@test.local'),
  ('b0000000-0000-0000-0000-000000000003', 'm03@test.local'),
  ('b0000000-0000-0000-0000-000000000004', 'm04@test.local'),
  ('b0000000-0000-0000-0000-000000000005', 'm05@test.local'),
  ('b0000000-0000-0000-0000-000000000006', 'm06@test.local'),
  ('b0000000-0000-0000-0000-000000000007', 'm07@test.local');
INSERT INTO organizations (id, name, type, invite_code, join_slug, stripe_account_id) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Money A', 'fraternity', 'MONEYA1', 'money-a', 'acct_money_a'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'Money B', 'fraternity', 'MONEYB1', 'money-b', 'acct_money_b');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'treasurer', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000004', 'advisor', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000005', 'treasurer', 'active'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000006', 'treasurer', 'suspended'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000007', 'travel_coordinator', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email) VALUES
  ('b2000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002', 'Member Two', 'm02@test.local'),
  ('b2000000-0000-0000-0000-000000000003', 'bbbbbbbb-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000003', 'Member Three', 'm03@test.local');
INSERT INTO payment_items (id, org_id, title, category, amount) VALUES
  ('b5000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'Fall dues', 'dues', 100);
INSERT INTO payments (id, org_id, member_id, payment_item_id, amount, paid_amount, status, late_fee) VALUES
  ('b4000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000002', 'b5000000-0000-0000-0000-000000000001', 100, 0, 'pending', 5),
  ('b4000000-0000-0000-0000-000000000003', 'bbbbbbbb-0000-0000-0000-000000000001', 'b2000000-0000-0000-0000-000000000003', 'b5000000-0000-0000-0000-000000000001', 100, 0, 'pending', 0);

-- ── 1. The switch ────────────────────────────────────────────
SELECT is((SELECT value->>'mode' FROM platform_settings WHERE key = 'payments_mode'), 'off', 'card payments start off for the whole platform');
SELECT is((SELECT count(*)::int FROM org_payment_settings WHERE org_id = 'bbbbbbbb-0000-0000-0000-000000000001'), 0, 'a new chapter has nothing switched on');
SELECT throws_ok($$INSERT INTO org_payment_settings (org_id, mode) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'live')$$, '23514', NULL, 'real payments cannot be switched on, even by the server');
INSERT INTO org_payment_settings (org_id, mode) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'test');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM org_payment_settings), 1, 'the treasurer can see their switch');
SELECT throws_ok($$UPDATE org_payment_settings SET rehearsal_passed_at = now()$$, '42501', NULL, 'the treasurer cannot mark the $1 test as passed by hand');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM org_payment_settings), 0, 'a member cannot see it');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── 2. Each chapter's own account ────────────────────────────
SELECT throws_ok($$UPDATE organizations SET stripe_account_id = 'acct_money_a' WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002'$$, 'P0001', NULL, 'two chapters cannot share an account');
SELECT throws_ok($$INSERT INTO payment_checkouts (org_id, payment_id, provider, mode, account_id, amount_cents) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000002', 'stripe', 'test', 'acct_money_b', 10000)$$, 'P0001', NULL, 'a payment cannot go to another chapter''s account');
SELECT throws_ok($$INSERT INTO payment_checkouts (org_id, payment_id, provider, mode, account_id, amount_cents) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000002', 'stripe', 'live', 'acct_money_a', 10000)$$, '23514', NULL, 'a real payment cannot be saved');

-- ── 3. A card payment counts once ────────────────────────────
INSERT INTO payment_checkouts (id, org_id, payment_id, provider, mode, account_id, amount_cents, late_fee_cents, status, checkout_id) VALUES
  ('b6000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000002', 'stripe', 'test', 'acct_money_a', 10500, 500, 'open', 'cs_2');
SELECT throws_ok($$INSERT INTO payment_checkouts (org_id, payment_id, provider, mode, account_id, amount_cents) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000002', 'stripe', 'test', 'acct_money_a', 10500)$$, '23505', NULL, 'one open payment page per charge');
SELECT throws_ok($$SELECT record_checkout_payment('b6000000-0000-0000-0000-000000000002', 'cs_2', 'pi_2', 1, NULL)$$, 'P0001', NULL, 'a different amount is refused');
SELECT is((record_checkout_payment('b6000000-0000-0000-0000-000000000002', 'cs_2', 'pi_2', 10500, NULL)->>'recorded'), 'true', 'the first notice records it');
SELECT is((record_checkout_payment('b6000000-0000-0000-0000-000000000002', 'cs_2', 'pi_2', 10500, NULL)->>'recorded'), 'false', 'the second does not');
SELECT is((SELECT paid_amount FROM payments WHERE id = 'b4000000-0000-0000-0000-000000000002'), 100.00::numeric, 'the late fee does not count toward the charge');
SELECT is((SELECT count(*)::int FROM payment_receipts WHERE payment_id = 'b4000000-0000-0000-0000-000000000002'), 1, 'one receipt');

-- ── 4. Cash and checks ───────────────────────────────────────
SELECT is((record_manual_payment('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000003', 4000, 'check', 'Check 1042', 'key-1', 'b0000000-0000-0000-0000-000000000001')->>'status'), 'partial', 'part of a charge by check');
SELECT is((record_manual_payment('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000003', 4000, 'check', 'Check 1042', 'key-1', 'b0000000-0000-0000-0000-000000000001')->>'recorded'), 'false', 'the same form twice is one payment');
SELECT throws_ok($$SELECT record_manual_payment('bbbbbbbb-0000-0000-0000-000000000002', 'b4000000-0000-0000-0000-000000000003', 100, 'cash', NULL, NULL, NULL)$$, 'P0002', NULL, 'another chapter''s charge cannot be paid');
SELECT throws_ok($$SELECT record_manual_payment('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000003', 0, 'cash', NULL, NULL, NULL)$$, 'P0001', NULL, 'nothing is not a payment');

SELECT is((SELECT late_fee FROM payments WHERE id = 'b4000000-0000-0000-0000-000000000002'), 0::numeric, 'a late fee that was paid is not asked for again');

-- ── 5. Refunds ───────────────────────────────────────────────
CREATE TEMP TABLE t_refund AS SELECT start_payment_refund('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000002', NULL, true, 'Left', 'b0000000-0000-0000-0000-000000000001') AS r;
SELECT is((SELECT (r->>'amount_cents')::int FROM t_refund), 10500, 'the whole charge and its late fee go back');
SELECT is((start_payment_refund('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000002', NULL, true, 'Left', NULL)->>'refund_id'), (SELECT r->>'refund_id' FROM t_refund), 'asking again finishes the same refund');
SELECT is((SELECT paid_amount FROM payments WHERE id = 'b4000000-0000-0000-0000-000000000002'), 100.00::numeric, 'nothing changes until it is confirmed');
SELECT is((SELECT finish_payment_refund((r->>'refund_id')::uuid, true, 're_2')->>'status' FROM t_refund), 'refunded', 'then the charge is refunded');
SELECT is((SELECT (finish_payment_refund((r->>'refund_id')::uuid, true, 're_2')->>'paid_amount')::numeric FROM t_refund), 0::numeric, 'finishing twice changes nothing more');
SELECT throws_ok($$SELECT start_payment_refund('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000002', NULL, true, NULL, NULL)$$, 'P0001', NULL, 'it cannot be refunded again');
SELECT is((start_payment_refund('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000003', NULL, false, NULL, NULL)->>'amount_cents'), '4000', 'cash can be handed back');

SELECT is((start_payment_refund('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000003', 1000, false, NULL, NULL, 'refund-key')->>'resumed'), 'true', 'an unfinished refund is finished before another starts');

-- ── 6. Who sees receipts ─────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM payment_receipts), 4, 'the treasurer sees every receipt');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM payment_receipts), 2, 'a member sees only their own');
SELECT is((SELECT count(*)::int FROM payment_checkouts), 0, 'and not someone else''s payment page');
SELECT throws_ok($$INSERT INTO payment_receipts (org_id, kind, method, amount_cents) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'payment', 'cash', 100)$$, '42501', NULL, 'nobody can write a receipt from the browser');
SELECT throws_ok($$SELECT record_manual_payment('bbbbbbbb-0000-0000-0000-000000000001', 'b4000000-0000-0000-0000-000000000003', 100, 'cash', NULL, NULL, NULL)$$, '42501', NULL, 'nor call the record step');
SELECT throws_ok($$SELECT report_payment_mismatch('bbbbbbbb-0000-0000-0000-000000000001', 'x:1', 'x')$$, '42501', NULL, 'nor report a difference');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000005","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM payment_receipts), 0, 'another chapter''s treasurer sees none');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM payment_receipts) + (SELECT count(*)::int FROM org_payment_settings), 0, 'nor does a suspended treasurer');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── 7. The nightly comparison ────────────────────────────────
SELECT is(report_payment_mismatch('bbbbbbbb-0000-0000-0000-000000000001', 'unknown:cs_9', 'Stripe took $5.00'), true, 'a new difference is written down');
SELECT is(report_payment_mismatch('bbbbbbbb-0000-0000-0000-000000000001', 'unknown:cs_9', 'Stripe took $5.00'), false, 'the next night adds nothing');
SELECT is((SELECT count(*)::int FROM tasks WHERE org_id = 'bbbbbbbb-0000-0000-0000-000000000001' AND assigned_to = 'b0000000-0000-0000-0000-000000000001'), 1, 'one task, for the treasurer');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM payment_mismatches), 0, 'members cannot read the details');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── 8. Receipt files ─────────────────────────────────────────
INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES
  ('receipts', 'bbbbbbbb-0000-0000-0000-000000000001/receipts/two.pdf', 'b0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000002');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'receipts'), 1, 'whoever uploaded a receipt can open it');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'receipts'), 1, 'so can the advisor');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'receipts'), 0, 'another member cannot');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000007","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'receipts'), 0, 'nor a travel coordinator, who cannot see payments');
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'receipts'), 0, 'nor a suspended treasurer');

-- ── 9. The dues list reads through the view, with its joins' columns ──
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*)::int FROM payment_charges WHERE org_id = 'bbbbbbbb-0000-0000-0000-000000000001' AND parent_pay_token IS NULL), 2, 'an advisor sees the charges without the parent links');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

-- ── 10. Card donations ───────────────────────────────────────
-- One connection cannot show two gifts racing: that is tested in
-- tests/unit/04-donations-local-db.test.ts. Old doubled donations stop
-- migration 222 from adding its once-only index, so it is left out here too.
DROP INDEX IF EXISTS public.uq_donations_card_payment;
INSERT INTO philanthropy_campaigns (id, org_id, title) VALUES
  ('b7000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'Food drive'),
  ('b7000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'Book drive');
INSERT INTO donations (campaign_id, org_id, amount, stripe_payment_intent_id) VALUES
  ('b7000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 10, 'pi_old'),
  ('b7000000-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 10, 'pi_old');
SELECT is((record_card_donation('bbbbbbbb-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', 'acct_money_a', 'cs_g1', 'pi_g1', 2500, 'Pat', NULL, NULL, false)->>'recorded'), 'true', 'a gift is recorded');
SELECT is((record_card_donation('bbbbbbbb-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', 'acct_money_a', 'cs_g1', 'pi_g1', 2500, 'Pat', NULL, NULL, false)->>'recorded'), 'false', 'the same gift again is not');
SELECT is((record_card_donation('bbbbbbbb-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', 'acct_money_a', 'cs_g2', NULL, 500, 'Pat', NULL, NULL, false)->>'recorded'), 'true', 'a different gift is, even without a payment id');
SELECT is((record_card_donation('bbbbbbbb-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', 'acct_money_a', 'cs_g2', 'pi_g2', 500, 'Pat', NULL, NULL, false)->>'recorded'), 'false', 'and is known again once it has one');
SELECT is((SELECT raised_amount FROM philanthropy_campaigns WHERE id = 'b7000000-0000-0000-0000-000000000001'), 50.00::numeric, 'the total is every donation added up');
SELECT is((SELECT count(*)::int FROM donations WHERE stripe_payment_intent_id = 'pi_old'), 2, 'old doubled donations are left alone');
SELECT is((SELECT count(*)::int FROM audit_logs WHERE action = 'donation_received' AND org_id = 'bbbbbbbb-0000-0000-0000-000000000001'), 2, 'each gift is logged once');
SELECT throws_ok($$SELECT record_card_donation('bbbbbbbb-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000002', 'acct_money_a', 'cs_g3', 'pi_g3', 500, 'Pat', NULL, NULL, false)$$, 'P0001', NULL, 'another chapter''s campaign is refused');
SELECT throws_ok($$SELECT record_card_donation('bbbbbbbb-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', 'acct_money_b', 'cs_g3', 'pi_g3', 500, 'Pat', NULL, NULL, false)$$, 'P0001', NULL, 'so is another chapter''s account');
SELECT throws_ok($$SELECT record_card_donation('bbbbbbbb-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', 'acct_money_a', 'cs_g3', 'pi_g3', 0, 'Pat', NULL, NULL, false)$$, 'P0001', NULL, 'and a gift of nothing');
SELECT is((SELECT count(*)::int FROM donations WHERE stripe_payment_intent_id = 'pi_g3'), 0, 'a refused gift saves nothing');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT throws_ok($$SELECT record_card_donation('bbbbbbbb-0000-0000-0000-000000000001', 'b7000000-0000-0000-0000-000000000001', 'acct_money_a', 'cs_g4', 'pi_g4', 500, 'Pat', NULL, NULL, false)$$, '42501', NULL, 'not even the treasurer can add a card gift by hand');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

SELECT * FROM finish();
ROLLBACK;
