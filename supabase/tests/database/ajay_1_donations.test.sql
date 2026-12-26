-- Donations are recorded by the server (migration 229). Run with: supabase test db
-- People: 1 philanthropy chair, 2 member, 3 suspended philanthropy chair, 4 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2290000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p229-' || g || '@test.local' FROM generate_series(1, 4) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a229aaaa-0000-0000-0000-000000000000', 'Giving chapter', 'fraternity', 'A229ONE1', 'a229-one'),
  ('a229bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A229TWO2', 'a229-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a229aaaa-0000-0000-0000-000000000000', 'a2290000-0000-0000-0000-000000000001', 'philanthropy_chair', 'active'),
  ('a229aaaa-0000-0000-0000-000000000000', 'a2290000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a229aaaa-0000-0000-0000-000000000000', 'a2290000-0000-0000-0000-000000000003', 'philanthropy_chair', 'suspended'),
  ('a229bbbb-0000-0000-0000-000000000000', 'a2290000-0000-0000-0000-000000000004', 'owner', 'active');
INSERT INTO philanthropy_campaigns (id, org_id, title, is_active) VALUES
  ('a2297000-0000-0000-0000-000000000001', 'a229aaaa-0000-0000-0000-000000000000', 'Food drive', true);

-- ── The server records gifts ─────────────────────────────────
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT lives_ok($$INSERT INTO donations (id, campaign_id, org_id, donor_name, amount) VALUES
  ('a2298000-0000-0000-0000-000000000001', 'a2297000-0000-0000-0000-000000000001', 'a229aaaa-0000-0000-0000-000000000000', 'Cash donor', 20)$$,
  'the server records a cash gift');
SELECT is((record_card_donation('a229aaaa-0000-0000-0000-000000000000', 'a2297000-0000-0000-0000-000000000001', 'acct_p229', 'cs_p229', 'pi_p229', 3000, 'Card donor', NULL, NULL, false)->>'raised')::numeric,
  50::numeric, 'and a card gift, with the right total');
RESET ROLE;

-- ── Nobody else writes them ──────────────────────────────────
SET LOCAL ROLE authenticated;
DO $$
DECLARE r record;
BEGIN
  CREATE TEMP TABLE tried (who text, what text, code text);
  FOR r IN SELECT p.n, p.who, w.what, w.stmt FROM (VALUES
      (1, 'the philanthropy chair'), (2, 'a member'), (3, 'a suspended philanthropy chair'), (4, 'another chapter''s owner')) AS p(n, who)
    CROSS JOIN (VALUES
      ('add', 'INSERT INTO donations (campaign_id, org_id, amount) VALUES (''a2297000-0000-0000-0000-000000000001'', ''a229aaaa-0000-0000-0000-000000000000'', 500)'),
      ('change', 'UPDATE donations SET amount = 500'),
      ('delete', 'DELETE FROM donations')) AS w(what, stmt)
  LOOP
    PERFORM set_config('request.jwt.claims', json_build_object(
      'sub', 'a2290000-0000-0000-0000-' || lpad(r.n::text, 12, '0'), 'role', 'authenticated')::text, true);
    BEGIN
      EXECUTE r.stmt;
      INSERT INTO tried VALUES (r.who, r.what, 'allowed');
    EXCEPTION WHEN OTHERS THEN INSERT INTO tried VALUES (r.who, r.what, SQLSTATE); END;
  END LOOP;
END;
$$;
SELECT is(code, '42501', who || ' cannot ' || what || ' a donation directly') FROM tried;

SELECT set_config('request.jwt.claims', '{"sub":"a2290000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT sum(amount) FROM donations), 50::numeric, 'the philanthropy chair still reads the gifts');
SELECT set_config('request.jwt.claims', '{"sub":"a2290000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM donations), 0::bigint, 'another chapter reads none');

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$INSERT INTO donations (campaign_id, org_id, amount) VALUES ('a2297000-0000-0000-0000-000000000001', 'a229aaaa-0000-0000-0000-000000000000', 500)$$,
  '42501', NULL, 'a signed-out person cannot add a donation directly');
SELECT throws_ok($$SELECT record_card_donation('a229aaaa-0000-0000-0000-000000000000', 'a2297000-0000-0000-0000-000000000001', 'acct_p229', 'cs_x', 'pi_x', 3000, 'X', NULL, NULL, false)$$,
  '42501', NULL, 'nor call the server''s step');
RESET ROLE;
SELECT is((SELECT count(*) FROM donations WHERE org_id = 'a229aaaa-0000-0000-0000-000000000000'), 2::bigint, 'only the two gifts the server recorded are there');

SELECT * FROM finish();
ROLLBACK;
