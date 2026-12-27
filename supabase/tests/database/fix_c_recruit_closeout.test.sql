-- Recruit closeout (migration 352). Run with: supabase test db
-- People: 1 president, 2 general member, 3 another chapter's president.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3680000-0000-0000-0000-00000000000' || g)::uuid, 'p368-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a368aaaa-0000-0000-0000-000000000000', 'Chapter 368', 'fraternity', 'A368ONE1', 'a368-one'), ('a368bbbb-0000-0000-0000-000000000000', 'Other 368', 'fraternity', 'A368TWO2', 'a368-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a368aaaa-0000-0000-0000-000000000000', 'a3680000-0000-0000-0000-000000000001', 'president', 'active'),
  ('a368aaaa-0000-0000-0000-000000000000', 'a3680000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a368bbbb-0000-0000-0000-000000000000', 'a3680000-0000-0000-0000-000000000003', 'president', 'active');
INSERT INTO pnm_leads (id, org_id, full_name, email, phone, stage, opted_out) VALUES
  ('a3681000-0000-0000-0000-000000000001', 'a368aaaa-0000-0000-0000-000000000000', 'Met', 'm@x.test', '1', 'met', false),
  ('a3681000-0000-0000-0000-000000000002', 'a368aaaa-0000-0000-0000-000000000000', 'Joined', 'j@x.test', '2', 'accepted', false),
  ('a3681000-0000-0000-0000-000000000003', 'a368aaaa-0000-0000-0000-000000000000', 'No texts', 'n@x.test', '3', 'met', true);

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a3680000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT throws_ok($$SELECT pnm_closeout('a368aaaa-0000-0000-0000-000000000000')$$, '42501', NULL, 'a member cannot close out');
DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT throws_ok($$SELECT pnm_closeout('a368aaaa-0000-0000-0000-000000000000')$$, '42501', NULL, 'nor another chapter');

DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT is((SELECT pnm_closeout('a368aaaa-0000-0000-0000-000000000000')), 3, 'closeout archives everyone');
SELECT is((SELECT count(*) FROM pnm_leads WHERE org_id = 'a368aaaa-0000-0000-0000-000000000000' AND email IS NOT NULL), 3::bigint, 'and by default removes nothing');
SELECT lives_ok($$SELECT pnm_restore('a368aaaa-0000-0000-0000-000000000000', 'a3681000-0000-0000-0000-000000000001')$$, 'one can be restored');
SELECT is((SELECT archived_at FROM pnm_leads WHERE id = 'a3681000-0000-0000-0000-000000000001'), NULL, 'and is active again');
SELECT lives_ok($$SELECT set_recruit_retention('a368aaaa-0000-0000-0000-000000000000', true)$$, 'choose to remove contact details');
SELECT is((SELECT pnm_closeout('a368aaaa-0000-0000-0000-000000000000')), 1, 'the next closeout');
SELECT results_eq($$SELECT full_name, email, phone FROM pnm_leads WHERE org_id = 'a368aaaa-0000-0000-0000-000000000000' ORDER BY full_name$$,
  $$VALUES ('Joined'::text, 'j@x.test'::text, '2'::text), ('Met', NULL, NULL), ('No texts', NULL, '3')$$,
  'keeps those who joined, and the number that asked for no texts');

SELECT * FROM finish();
ROLLBACK;
