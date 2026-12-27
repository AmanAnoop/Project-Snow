-- Hiding and reordering lessons (migration 351). Run with: supabase test db
-- People: 1 president, 2 general member, 3 another chapter's president.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email) SELECT ('a3500000-0000-0000-0000-00000000000' || g)::uuid, 'p350-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a350aaaa-0000-0000-0000-000000000000', 'Chapter 350', 'fraternity', 'A350ONE1', 'a350-one'), ('a350bbbb-0000-0000-0000-000000000000', 'Other 350', 'fraternity', 'A350TWO2', 'a350-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a350aaaa-0000-0000-0000-000000000000', 'a3500000-0000-0000-0000-000000000001', 'president', 'active'),
  ('a350aaaa-0000-0000-0000-000000000000', 'a3500000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a350bbbb-0000-0000-0000-000000000000', 'a3500000-0000-0000-0000-000000000003', 'president', 'active');
INSERT INTO nme_modules (id, org_id, title, order_index, is_required) VALUES
  ('a3501000-0000-0000-0000-000000000001', 'a350aaaa-0000-0000-0000-000000000000', 'One', 0, true),
  ('a3501000-0000-0000-0000-000000000002', 'a350aaaa-0000-0000-0000-000000000000', 'Two', 1, true);

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'a3500000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;

DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SET LOCAL ROLE authenticated;
SELECT lives_ok($$UPDATE nme_modules SET is_hidden = true WHERE id = 'a3501000-0000-0000-0000-000000000002'$$, 'an officer hides a lesson');
SELECT is((SELECT is_required FROM nme_modules WHERE id = 'a3501000-0000-0000-0000-000000000002'), false, 'a hidden lesson is not required');
SELECT lives_ok($$SELECT nme_reorder('a350aaaa-0000-0000-0000-000000000000', ARRAY['a3501000-0000-0000-0000-000000000002','a3501000-0000-0000-0000-000000000001']::uuid[])$$, 'and reorders');
SELECT results_eq($$SELECT title FROM nme_modules WHERE org_id = 'a350aaaa-0000-0000-0000-000000000000' ORDER BY order_index$$,
  $$VALUES ('Two'::text), ('One')$$, 'in the order given');

DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT is((SELECT count(*) FROM nme_modules), 1::bigint, 'a member does not see the hidden one');
SELECT throws_ok($$SELECT nme_reorder('a350aaaa-0000-0000-0000-000000000000', ARRAY['a3501000-0000-0000-0000-000000000001']::uuid[])$$, 'P0001', NULL, 'or reorder');

DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT throws_ok($$SELECT nme_reorder('a350aaaa-0000-0000-0000-000000000000', ARRAY['a3501000-0000-0000-0000-000000000001']::uuid[])$$, 'P0001', NULL, 'nor another chapter');

DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
UPDATE nme_modules SET is_hidden = false WHERE id = 'a3501000-0000-0000-0000-000000000002';
SELECT is((SELECT is_required FROM nme_modules WHERE id = 'a3501000-0000-0000-0000-000000000002'), true, 'shown again, it is required as before');

SELECT * FROM finish();
ROLLBACK;
