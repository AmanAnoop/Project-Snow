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

CREATE FUNCTION pg_temp.batch() RETURNS uuid[] LANGUAGE sql AS $$
  SELECT array_agg(id) FROM public.pnm_leads WHERE org_id = 'a368aaaa-0000-0000-0000-000000000000' AND archived_at IS NULL;
$$;
CREATE FUNCTION pg_temp.close(p_remove boolean, p_ids uuid[] DEFAULT pg_temp.batch()) RETURNS int LANGUAGE sql AS $$
  SELECT public.pnm_closeout('a368aaaa-0000-0000-0000-000000000000', p_ids, p_remove);
$$;
INSERT INTO platform_settings (key, value) VALUES ('feature_flags', '{"recruitment_closeout": true}')
ON CONFLICT (key) DO UPDATE SET value = platform_settings.value || excluded.value;

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT throws_ok($$SELECT pg_temp.close(false)$$, '42501', NULL, 'refused while the chapter switch is off');
RESET ROLE;
-- Only the platform may change a chapter's switches, so act as it: no one signed in.
SELECT set_config('request.jwt.claims', '', true);
UPDATE organizations SET settings = '{"platform_modules": {"recruitment_closeout": true}}' WHERE id = 'a368aaaa-0000-0000-0000-000000000000';
UPDATE platform_settings SET value = value || '{"recruitment_closeout": false}' WHERE key = 'feature_flags';
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT throws_ok($$SELECT pg_temp.close(false)$$, '42501', NULL, 'and while the platform switch is off');
RESET ROLE;
UPDATE platform_settings SET value = value || '{"recruitment_closeout": true}' WHERE key = 'feature_flags';
SET LOCAL ROLE authenticated;

DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT throws_ok($$SELECT pg_temp.close(false)$$, '42501', NULL, 'a member cannot close out');
DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT throws_ok($$SELECT pg_temp.close(false)$$, '42501', NULL, 'nor another chapter');

DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT throws_ok($$SELECT pg_temp.close(true)$$, 'P0001', NULL, 'the confirmed contact choice has to match the saved one');
SELECT throws_ok($$SELECT pg_temp.close(false, ARRAY['a3681000-0000-0000-0000-000000000001']::uuid[])$$, 'P0001', NULL, 'and the list has to be the whole list');
-- First rush, contacts kept.
SELECT is((SELECT pg_temp.close(false)), 3, 'closeout archives the confirmed batch');
SELECT is((SELECT count(*) FROM pnm_leads WHERE org_id = 'a368aaaa-0000-0000-0000-000000000000' AND email IS NOT NULL), 3::bigint, 'and removes nothing');
SELECT throws_ok($$SELECT pg_temp.close(false, ARRAY['a3681000-0000-0000-0000-000000000001', 'a3681000-0000-0000-0000-000000000002', 'a3681000-0000-0000-0000-000000000003']::uuid[])$$,
  'P0001', NULL, 'a second officer confirming the same list is told to look again');

-- Second rush, one officer turns removal on while another still has the old choice on screen.
INSERT INTO pnm_leads (id, org_id, full_name, email, phone, stage) VALUES
  ('a3681000-0000-0000-0000-000000000004', 'a368aaaa-0000-0000-0000-000000000000', 'Next rush', 'x@x.test', '4', 'met');
SELECT lives_ok($$SELECT set_recruit_retention('a368aaaa-0000-0000-0000-000000000000', true)$$, 'choose to remove contact details');
SELECT throws_ok($$SELECT pg_temp.close(false)$$, 'P0001', NULL, 'the old choice no longer confirms');
SELECT is((SELECT pg_temp.close(true)), 1, 'the second batch');
SELECT results_eq($$SELECT full_name, email, phone FROM pnm_leads WHERE org_id = 'a368aaaa-0000-0000-0000-000000000000' ORDER BY full_name$$,
  $$VALUES ('Joined'::text, 'j@x.test'::text, '2'::text), ('Met', 'm@x.test', '1'), ('Next rush', NULL, NULL), ('No texts', 'n@x.test', '3')$$,
  'the first rush keeps its contacts');
SELECT lives_ok($$SELECT pnm_restore('a368aaaa-0000-0000-0000-000000000000', 'a3681000-0000-0000-0000-000000000001')$$, 'one can be restored');
SELECT is((SELECT archived_at FROM pnm_leads WHERE id = 'a3681000-0000-0000-0000-000000000001'), NULL, 'and is active again');

SELECT * FROM finish();
ROLLBACK;
