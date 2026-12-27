-- The applicant email choice (migration 343). 1 owner, 2 member, 3 another club's owner.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3920000-0000-0000-0000-00000000000' || g)::uuid, 'p392-' || g || '@test.local' FROM generate_series(1, 3) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug, settings) VALUES
  ('c392aaaa-0000-0000-0000-000000000000', 'Club', 'general_org', 'C392ONE1', 'c392-one', '{"kept":"yes"}'),
  ('c392bbbb-0000-0000-0000-000000000000', 'Other', 'general_org', 'C392TWO2', 'c392-two', '{}');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('c392aaaa-0000-0000-0000-000000000000', 'c3920000-0000-0000-0000-000000000001', 'owner', 'active'),
  ('c392aaaa-0000-0000-0000-000000000000', 'c3920000-0000-0000-0000-000000000002', 'general_member', 'active'),
  ('c392bbbb-0000-0000-0000-000000000000', 'c3920000-0000-0000-0000-000000000003', 'owner', 'active');

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3920000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.turn(x boolean) RETURNS void LANGUAGE sql AS $$
  SELECT public.set_applicant_emails('c392aaaa-0000-0000-0000-000000000000', x);
$$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT throws_ok($$SELECT pg_temp.turn(true)$$, '42501', NULL, 'a member cannot turn it on');
DO $$ BEGIN PERFORM pg_temp.sign_in(3); END $$;
SELECT throws_ok($$SELECT pg_temp.turn(true)$$, '42501', NULL, 'nor another club''s owner');
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT lives_ok($$SELECT pg_temp.turn(true)$$, 'the owner can');
SELECT is((SELECT settings FROM organizations WHERE id = 'c392aaaa-0000-0000-0000-000000000000'),
  '{"kept":"yes","email_applicants":true}'::jsonb, 'and the other settings stay');
SELECT ok(NOT has_function_privilege('anon', 'public.set_applicant_emails(uuid, boolean)', 'EXECUTE'), 'signed out cannot call it');

SELECT * FROM finish();
ROLLBACK;
