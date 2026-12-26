-- Who counts as an active officer (migration 228). Run with: supabase test db
-- Each rule is checked by acting as that person straight against the database.
-- People: 1 president, 2 social chair, 3 treasurer, 4 recruitment chair, 5 member,
-- 6 to 9 the same four offices suspended, 10 another chapter's owner, 11 the invited person.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email, email_confirmed_at)
SELECT ('a2280000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p228-' || g || '@test.local', now()
FROM generate_series(1, 11) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a228aaaa-0000-0000-0000-000000000000', 'Officer chapter', 'fraternity', 'A228ONE1', 'a228-one'),
  ('a228bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A228TWO2', 'a228-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000001', 'president', 'active'),
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000002', 'social_chair', 'active'),
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000003', 'treasurer', 'active'),
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000004', 'recruitment_chair', 'active'),
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000005', 'general_member', 'active'),
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000006', 'president', 'suspended'),
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000007', 'social_chair', 'suspended'),
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000008', 'treasurer', 'suspended'),
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000009', 'recruitment_chair', 'suspended'),
  ('a228bbbb-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000010', 'owner', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email, phone) VALUES
  ('a2282000-0000-0000-0000-000000000005', 'a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000005', 'Member M', 'p228-5@test.local', '555-0005'),
  ('a2282000-0000-0000-0000-000000000008', 'a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000008', 'Suspended T', 'p228-8@test.local', '555-0008');
INSERT INTO events (id, org_id, title, type, starts_at, status) VALUES
  ('a2283000-0000-0000-0000-000000000001', 'a228aaaa-0000-0000-0000-000000000000', 'Mixer', 'mixer', now() + interval '3 days', 'upcoming');
INSERT INTO payment_items (id, org_id, title, amount) VALUES
  ('a2285000-0000-0000-0000-000000000001', 'a228aaaa-0000-0000-0000-000000000000', 'Dues', 100);
INSERT INTO payments (id, org_id, member_id, payment_item_id, amount) VALUES
  ('a2284000-0000-0000-0000-000000000005', 'a228aaaa-0000-0000-0000-000000000000', 'a2282000-0000-0000-0000-000000000005', 'a2285000-0000-0000-0000-000000000001', 100),
  ('a2284000-0000-0000-0000-000000000008', 'a228aaaa-0000-0000-0000-000000000000', 'a2282000-0000-0000-0000-000000000008', 'a2285000-0000-0000-0000-000000000001', 100);
INSERT INTO budgets (id, org_id, label, period, total_budget) VALUES
  ('a2286000-0000-0000-0000-000000000001', 'a228aaaa-0000-0000-0000-000000000000', 'Fall', 'semester', 1000);
INSERT INTO finance_transactions (org_id, source, occurred_at, amount) VALUES
  ('a228aaaa-0000-0000-0000-000000000000', 'manual', now(), 40);
INSERT INTO reimbursements (org_id, submitted_by, amount, category, description) VALUES
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000005', 20, 'supplies', 'Tape');
INSERT INTO pnm_leads (id, org_id, full_name) VALUES
  ('a2287000-0000-0000-0000-000000000001', 'a228aaaa-0000-0000-0000-000000000000', 'Recruit R');
INSERT INTO risk_checklists (id, org_id, event_id) VALUES
  ('a2288000-0000-0000-0000-000000000001', 'a228aaaa-0000-0000-0000-000000000000', 'a2283000-0000-0000-0000-000000000001');
INSERT INTO risk_approvals (org_id, checklist_id, approval_role, approved_by) VALUES
  ('a228aaaa-0000-0000-0000-000000000000', 'a2288000-0000-0000-0000-000000000001', 'risk_manager', 'a2280000-0000-0000-0000-000000000006');
INSERT INTO org_positions (org_id, key, title) VALUES
  ('a228aaaa-0000-0000-0000-000000000000', 'p228_seat', 'Test seat');
INSERT INTO org_officer_invites (org_id, position_id, email, token_hash, expires_at, created_by)
SELECT p.org_id, p.id, 'p228-11@test.local', encode(extensions.digest(t.token, 'sha256'), 'hex'), now() + interval '1 day', t.sender
FROM org_positions p, (VALUES
  ('p228-from-suspended', 'a2280000-0000-0000-0000-000000000006'::uuid)) AS t(token, sender)
WHERE p.org_id = 'a228aaaa-0000-0000-0000-000000000000' AND p.key = 'p228_seat';

-- Acts as person n, or signed out when n is null.
CREATE FUNCTION pg_temp.act_as(n int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF n IS NULL THEN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object(
      'sub', 'a2280000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  END IF;
END;
$$;

-- ── 1. The checks themselves ─────────────────────────────────
SELECT pg_temp.act_as(1);
SELECT ok(public.is_org_officer(o) AND public.is_org_admin(o) AND public.is_org_president_or_owner(o)
    AND public.is_org_finance_officer(o) AND public.is_org_budget_editor(o) AND public.can_view_org_payments(o)
    AND public.is_active_org_member(o) AND public.org_role(o) = 'president',
  'an active president passes every officer check') FROM (SELECT 'a228aaaa-0000-0000-0000-000000000000'::uuid AS o) x;
SELECT ok(NOT public.is_org_owner('a228aaaa-0000-0000-0000-000000000000'), 'and is not the owner');

CREATE TEMP TABLE checks (n int, who text, org_role text, answers boolean[]);
DO $$
DECLARE r record; o uuid := 'a228aaaa-0000-0000-0000-000000000000';
BEGIN
  FOR r IN SELECT * FROM (VALUES (5, 'a member'), (6, 'a suspended president'), (7, 'a suspended social chair'),
      (8, 'a suspended treasurer'), (9, 'a suspended recruitment chair'), (10, 'another chapter''s owner'),
      (NULL, 'a signed-out person')) AS p(n, who) LOOP
    PERFORM pg_temp.act_as(r.n);
    INSERT INTO checks VALUES (r.n, r.who, public.org_role(o), ARRAY[public.is_org_officer(o), public.is_org_admin(o),
      public.is_org_president_or_owner(o), public.is_org_owner(o), public.is_org_finance_officer(o),
      public.is_org_budget_editor(o), public.can_view_org_payments(o),
      public.org_role_in(o, ARRAY['president', 'social_chair', 'treasurer', 'recruitment_chair', 'owner'])]);
  END LOOP;
END;
$$;
SELECT is(answers, array_fill(false, ARRAY[8]), who || ' passes no officer check, and the answer is never empty') FROM checks;
SELECT is(org_role, CASE WHEN n = 5 THEN 'general_member' END, who || ' has the right role for today') FROM checks;

-- ── 2. Events ────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(2);
SELECT lives_ok($$INSERT INTO events (org_id, title, type, starts_at) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'By the social chair', 'mixer', now() + interval '5 days')$$,
  'the social chair creates an event');
SELECT lives_ok($$UPDATE events SET title = 'Fall mixer' WHERE id = 'a2283000-0000-0000-0000-000000000001'$$, 'and edits one');

SELECT pg_temp.act_as(5);
SELECT throws_ok($$INSERT INTO events (org_id, title, type, starts_at) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'No', 'mixer', now())$$, '42501', NULL, 'a member cannot create an event');
SELECT pg_temp.act_as(6);
SELECT throws_ok($$INSERT INTO events (org_id, title, type, starts_at) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'No', 'mixer', now())$$, '42501', NULL, 'nor a suspended president');
SELECT pg_temp.act_as(7);
SELECT throws_ok($$INSERT INTO events (org_id, title, type, starts_at) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'No', 'mixer', now())$$, '42501', NULL, 'nor a suspended social chair');
UPDATE events SET title = 'Changed by 7' WHERE id = 'a2283000-0000-0000-0000-000000000001';
DELETE FROM events WHERE id = 'a2283000-0000-0000-0000-000000000001';
SELECT is((SELECT count(*) FROM events WHERE id = 'a2283000-0000-0000-0000-000000000001'), 1::bigint, 'who still sees the event as a member');
SELECT pg_temp.act_as(10);
SELECT throws_ok($$INSERT INTO events (org_id, title, type, starts_at) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'No', 'mixer', now())$$, '42501', NULL, 'nor another chapter''s owner');
UPDATE events SET title = 'Changed by 10' WHERE id = 'a2283000-0000-0000-0000-000000000001';
SET LOCAL ROLE anon;
SELECT pg_temp.act_as(NULL);
SELECT throws_ok($$INSERT INTO events (org_id, title, type, starts_at) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'No', 'mixer', now())$$, '42501', NULL, 'nor a signed-out person');
RESET ROLE;
SELECT is((SELECT title FROM events WHERE id = 'a2283000-0000-0000-0000-000000000001'), 'Fall mixer', 'the event is as the social chair left it');

-- ── 3. Money ─────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(3);
SELECT is((SELECT count(*) FROM payments), 2::bigint, 'the treasurer sees every charge');
SELECT is((SELECT count(*) FROM finance_transactions), 1::bigint, 'and the transactions');
SELECT is((SELECT count(*) FROM reimbursements), 1::bigint, 'and the reimbursements');
SELECT lives_ok($$UPDATE payments SET amount = 110 WHERE id = 'a2284000-0000-0000-0000-000000000005'$$, 'and changes a charge');
SELECT lives_ok($$UPDATE budgets SET total_budget = 1200 WHERE id = 'a2286000-0000-0000-0000-000000000001'$$, 'and the budget');

SELECT pg_temp.act_as(8);
SELECT is((SELECT array_agg(id) FROM payments), ARRAY['a2284000-0000-0000-0000-000000000008'::uuid], 'a suspended treasurer sees their own charge only');
SELECT is((SELECT count(*) FROM finance_transactions), 0::bigint, 'no transactions');
SELECT is((SELECT count(*) FROM reimbursements), 0::bigint, 'and nobody else''s reimbursement');
SELECT throws_ok($$INSERT INTO payment_items (org_id, title, amount) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'No', 1)$$, '42501', NULL, 'they cannot add a charge');
SELECT throws_ok($$INSERT INTO budgets (org_id, label, period) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'No', 'annual')$$, '42501', NULL, 'or a budget');
UPDATE payments SET amount = 1;
UPDATE budgets SET total_budget = 1;
UPDATE reimbursements SET notes = 'by 8';

SELECT pg_temp.act_as(5);
SELECT is((SELECT count(*) FROM payments), 1::bigint, 'a member sees their own charge');
UPDATE payments SET amount = 1;
UPDATE budgets SET total_budget = 1;
SELECT pg_temp.act_as(10);
SELECT is((SELECT count(*) FROM payments) + (SELECT count(*) FROM finance_transactions) + (SELECT count(*) FROM budgets) + (SELECT count(*) FROM reimbursements),
  0::bigint, 'another chapter''s owner sees none of it');
UPDATE budgets SET total_budget = 1;
RESET ROLE;
SELECT is((SELECT amount FROM payments WHERE id = 'a2284000-0000-0000-0000-000000000005'), 110::numeric, 'the charge is as the treasurer left it');
SELECT is((SELECT amount FROM payments WHERE id = 'a2284000-0000-0000-0000-000000000008'), 100::numeric, 'and nobody changed their own');
SELECT is((SELECT total_budget FROM budgets WHERE id = 'a2286000-0000-0000-0000-000000000001'), 1200::numeric, 'so is the budget');
SELECT is((SELECT notes FROM reimbursements WHERE org_id = 'a228aaaa-0000-0000-0000-000000000000'), NULL, 'and the reimbursement');

-- ── 4. Recruitment and risk ──────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(4);
SELECT lives_ok($$INSERT INTO pnm_relationships (pnm_id, member_id, relationship_type) VALUES ('a2287000-0000-0000-0000-000000000001', 'a2282000-0000-0000-0000-000000000005', 'friend')$$, 'the recruitment chair links a recruit to a member');
SELECT lives_ok($$INSERT INTO pnm_rush_matches (org_id, pnm_id, member_id, score) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'a2287000-0000-0000-0000-000000000001', 'a2282000-0000-0000-0000-000000000005', 50)$$, 'saves a match');
SELECT lives_ok($$INSERT INTO pnm_enrichment_logs (org_id, pnm_id) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'a2287000-0000-0000-0000-000000000001')$$, 'and logs a lookup');

DO $$
DECLARE r record;
BEGIN
  CREATE TEMP TABLE refused (who text, tbl text, code text);
  FOR r IN SELECT * FROM (VALUES (5, 'a member'), (9, 'a suspended recruitment chair'), (10, 'another chapter''s owner')) AS p(n, who) LOOP
    PERFORM pg_temp.act_as(r.n);
    BEGIN
      INSERT INTO pnm_relationships (pnm_id, member_id, relationship_type) VALUES ('a2287000-0000-0000-0000-000000000001', 'a2282000-0000-0000-0000-000000000008', 'friend');
      INSERT INTO refused VALUES (r.who, 'a recruit link', 'allowed');
    EXCEPTION WHEN OTHERS THEN INSERT INTO refused VALUES (r.who, 'a recruit link', SQLSTATE); END;
    BEGIN
      INSERT INTO pnm_rush_matches (org_id, pnm_id, member_id, score) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'a2287000-0000-0000-0000-000000000001', 'a2282000-0000-0000-0000-000000000008', 50);
      INSERT INTO refused VALUES (r.who, 'a match', 'allowed');
    EXCEPTION WHEN OTHERS THEN INSERT INTO refused VALUES (r.who, 'a match', SQLSTATE); END;
    BEGIN
      INSERT INTO pnm_enrichment_logs (org_id, pnm_id) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'a2287000-0000-0000-0000-000000000001');
      INSERT INTO refused VALUES (r.who, 'a lookup', 'allowed');
    EXCEPTION WHEN OTHERS THEN INSERT INTO refused VALUES (r.who, 'a lookup', SQLSTATE); END;
  END LOOP;
END;
$$;
SELECT is(code, '42501', who || ' cannot add ' || tbl) FROM refused;
SELECT pg_temp.act_as(9);
SELECT is((SELECT count(*) FROM pnm_leads) + (SELECT count(*) FROM pnm_relationships) + (SELECT count(*) FROM pnm_rush_matches), 0::bigint,
  'a suspended recruitment chair sees no recruits');

SELECT pg_temp.act_as(6);
DELETE FROM risk_approvals WHERE checklist_id = 'a2288000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT is((SELECT count(*) FROM risk_approvals WHERE checklist_id = 'a2288000-0000-0000-0000-000000000001'), 1::bigint,
  'a suspended president cannot take back a risk approval');

UPDATE risk_checklists SET tier = 'high' WHERE id = 'a2288000-0000-0000-0000-000000000001';
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000010', 'advisor', 'suspended');
SELECT is(public.risk_approvals_needed('a2288000-0000-0000-0000-000000000001'), ARRAY['president'], 'an event does not wait for a suspended advisor');
UPDATE org_members SET status = 'active' WHERE org_id = 'a228aaaa-0000-0000-0000-000000000000' AND user_id = 'a2280000-0000-0000-0000-000000000010';
SELECT is(public.risk_approvals_needed('a2288000-0000-0000-0000-000000000001'), ARRAY['president', 'advisor'], 'it does wait for an active one');
DELETE FROM org_members WHERE org_id = 'a228aaaa-0000-0000-0000-000000000000' AND user_id = 'a2280000-0000-0000-0000-000000000010';

-- ── 5. Giving seats ──────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(6);
SELECT throws_ok($$SELECT public.create_officer_invite('a228aaaa-0000-0000-0000-000000000000', (SELECT id FROM org_positions WHERE org_id = 'a228aaaa-0000-0000-0000-000000000000' AND key = 'p228_seat'), 'p228-11@test.local', 7)$$,
  '42501', NULL, 'a suspended president cannot invite an officer');
SELECT pg_temp.act_as(11);
SELECT throws_ok($$SELECT public.accept_officer_invite('p228-from-suspended')$$, 'P0001', 'invite_revoked',
  'and an invite they sent earlier does not work while they are suspended');
SELECT pg_temp.act_as(1);
CREATE TEMP TABLE t_inv AS SELECT public.create_officer_invite('a228aaaa-0000-0000-0000-000000000000',
  (SELECT id FROM org_positions WHERE org_id = 'a228aaaa-0000-0000-0000-000000000000' AND key = 'p228_seat'), 'p228-11@test.local', 7) AS j;
SELECT pg_temp.act_as(11);
SELECT lives_ok($$SELECT public.accept_officer_invite((SELECT j->>'token' FROM t_inv))$$, 'an invite from the active president works');

RESET ROLE;
SELECT set_config('request.jwt.claims', '{}', true);
INSERT INTO org_seat_handoffs (id, org_id, position_id, from_user_id, to_user_id, effective_on, confirmed_by, status)
SELECT 'a2289000-0000-0000-0000-000000000001', p.org_id, p.id, 'a2280000-0000-0000-0000-000000000011', 'a2280000-0000-0000-0000-000000000005',
       public.org_today(p.org_id), 'a2280000-0000-0000-0000-000000000006', 'scheduled'
FROM org_positions p WHERE p.org_id = 'a228aaaa-0000-0000-0000-000000000000' AND p.key = 'p228_seat';
SELECT is(public._run_seat_handoff('a2289000-0000-0000-0000-000000000001')->>'status', 'failed',
  'a handoff confirmed by someone now suspended does not go through');

-- ── 6. What a suspended member keeps ─────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.act_as(8);
SELECT ok(public.is_org_member('a228aaaa-0000-0000-0000-000000000000'), 'a suspended person is still a member');
SELECT lives_ok($$INSERT INTO incident_reports (org_id, reported_by, incident_date, description) VALUES ('a228aaaa-0000-0000-0000-000000000000', 'a2280000-0000-0000-0000-000000000008', now(), 'Needs help')$$,
  'and can report an incident');
SELECT is((SELECT count(*) FROM incident_reports), 1::bigint, 'and read their own report');
SELECT is((SELECT array_agg(phone) FROM public.member_private_details('a228aaaa-0000-0000-0000-000000000000')), ARRAY['555-0008'], 'and their own contact details, nobody else''s');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
