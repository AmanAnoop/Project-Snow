-- A member submits a form only as themselves (migration 230). Run with: supabase test db
-- People: 1 secretary, 2 member, 3 another member, 4 suspended secretary,
-- 5 removed member, 6 another chapter's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('a2300000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'p230-' || g || '@test.local' FROM generate_series(1, 6) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('a230aaaa-0000-0000-0000-000000000000', 'Forms chapter', 'fraternity', 'A230ONE1', 'a230-one'),
  ('a230bbbb-0000-0000-0000-000000000000', 'Other chapter', 'fraternity', 'A230TWO2', 'a230-two');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('a230aaaa-0000-0000-0000-000000000000', 'a2300000-0000-0000-0000-000000000001', 'secretary', 'active'),
  ('a230aaaa-0000-0000-0000-000000000000', 'a2300000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('a230aaaa-0000-0000-0000-000000000000', 'a2300000-0000-0000-0000-000000000003', 'general_member', 'active'),
  ('a230aaaa-0000-0000-0000-000000000000', 'a2300000-0000-0000-0000-000000000004', 'secretary', 'suspended'),
  ('a230aaaa-0000-0000-0000-000000000000', 'a2300000-0000-0000-0000-000000000005', 'general_member', 'removed'),
  ('a230bbbb-0000-0000-0000-000000000000', 'a2300000-0000-0000-0000-000000000006', 'owner', 'active');
INSERT INTO member_profiles (id, org_id, user_id, full_name, email)
SELECT ('a2302000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid,
       CASE WHEN g = 6 THEN 'a230bbbb-0000-0000-0000-000000000000' ELSE 'a230aaaa-0000-0000-0000-000000000000' END::uuid,
       ('a2300000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid, 'Person ' || g, 'p230-' || g || '@test.local'
FROM generate_series(1, 6) g;
INSERT INTO forms (id, org_id, title) VALUES
  ('a2306000-0000-0000-0000-000000000001', 'a230aaaa-0000-0000-0000-000000000000', 'Dietary needs');

-- Person n submits the form as roster row m. Returns 'saved' or the error code.
CREATE FUNCTION pg_temp.submit(n int, m int) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', 'a2300000-0000-0000-0000-' || lpad(n::text, 12, '0'), 'role', 'authenticated')::text, true);
  INSERT INTO form_responses (form_id, member_id, responses)
  VALUES ('a2306000-0000-0000-0000-000000000001', ('a2302000-0000-0000-0000-' || lpad(m::text, 12, '0'))::uuid, '{}');
  RETURN 'saved';
EXCEPTION WHEN insufficient_privilege THEN RETURN SQLSTATE;
END;
$$;

SET LOCAL ROLE authenticated;
SELECT is(pg_temp.submit(2, 2), 'saved', 'a member submits their own form');
SELECT is(pg_temp.submit(2, 3), '42501', 'but not for another member');
SELECT is(pg_temp.submit(1, 3), '42501', 'nor can an officer, in someone else''s name');
SELECT is(pg_temp.submit(1, 1), 'saved', 'an officer submits their own');
SELECT is(pg_temp.submit(4, 4), 'saved', 'a suspended member can still fill in their own form');
SELECT is(pg_temp.submit(4, 3), '42501', 'but nobody else''s');
SELECT is(pg_temp.submit(5, 5), '42501', 'a removed member cannot submit');
SELECT is(pg_temp.submit(6, 6), '42501', 'nor another chapter''s owner, as themselves');
SELECT is(pg_temp.submit(6, 2), '42501', 'or as a member here');
SELECT set_config('request.jwt.claims', '{"sub":"a2300000-0000-0000-0000-000000000002","role":"authenticated"}', true);
SELECT throws_ok($$INSERT INTO form_responses (form_id, member_id) VALUES ('a2306000-0000-0000-0000-000000000001', NULL)$$, '42501', NULL,
  'a signed-in person cannot leave the name out');

-- ── Reading ──────────────────────────────────────────────────
SELECT is((SELECT count(*) FROM form_responses), 1::bigint, 'a member reads their own response');
SELECT set_config('request.jwt.claims', '{"sub":"a2300000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM form_responses), 3::bigint, 'the secretary reads the chapter''s responses');
SELECT set_config('request.jwt.claims', '{"sub":"a2300000-0000-0000-0000-000000000004","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM form_responses), 1::bigint, 'a suspended secretary reads only their own');
SELECT set_config('request.jwt.claims', '{"sub":"a2300000-0000-0000-0000-000000000006","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM form_responses), 0::bigint, 'another chapter reads none');

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SELECT throws_ok($$INSERT INTO form_responses (form_id, member_id) VALUES ('a2306000-0000-0000-0000-000000000001', NULL)$$, '42501', NULL,
  'a signed-out person cannot write one directly');

-- ── Public form links go through the server ──────────────────
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT lives_ok($$INSERT INTO form_responses (form_id, member_id, responses) VALUES ('a2306000-0000-0000-0000-000000000001', NULL, '{"_submitter_name":"Guest"}')$$,
  'the server still saves an answer from a public form link');

RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
