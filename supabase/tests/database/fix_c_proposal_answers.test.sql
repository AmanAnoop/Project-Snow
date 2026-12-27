-- Who answers a shared event proposal (migration 335). 1 is A's social chair, 2 is B's.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3860000-0000-0000-0000-00000000000' || g)::uuid, 'p386-' || g || '@test.local' FROM generate_series(1, 2) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c386aaaa-0000-0000-0000-000000000000', 'Chapter A', 'fraternity', 'C386AAA1', 'c386-a'),
  ('c386bbbb-0000-0000-0000-000000000000', 'Chapter B', 'sorority', 'C386BBB2', 'c386-b');
INSERT INTO org_members (org_id, user_id, role, status) VALUES
  ('c386aaaa-0000-0000-0000-000000000000', 'c3860000-0000-0000-0000-000000000001', 'social_chair', 'active'),
  ('c386bbbb-0000-0000-0000-000000000000', 'c3860000-0000-0000-0000-000000000002', 'social_chair', 'active');

CREATE FUNCTION pg_temp.sign_in(n int) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', 'c3860000-0000-0000-0000-00000000000' || n, 'role', 'authenticated')::text, true);
$$;
CREATE FUNCTION pg_temp.set_status(x text) RETURNS void LANGUAGE sql AS $$
  UPDATE public.interchapter_proposals SET status = x WHERE id = 'c3861000-0000-0000-0000-000000000001';
$$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
INSERT INTO interchapter_proposals (id, proposing_org_id, target_org_id, event_name) VALUES
  ('c3861000-0000-0000-0000-000000000001', 'c386aaaa-0000-0000-0000-000000000000', 'c386bbbb-0000-0000-0000-000000000000', 'Mixer');
SELECT throws_ok($$SELECT pg_temp.set_status('accepted')$$, '42501', NULL, 'the sender cannot accept');
SELECT throws_ok($$SELECT pg_temp.set_status('declined')$$, '42501', NULL, 'or decline');
DO $$ BEGIN PERFORM pg_temp.sign_in(2); END $$;
SELECT throws_ok($$SELECT pg_temp.set_status('cancelled')$$, '42501', NULL, 'the chapter asked cannot cancel an unanswered one');
SELECT lives_ok($$SELECT pg_temp.set_status('declined')$$, 'it declines');
DO $$ BEGIN PERFORM pg_temp.sign_in(1); END $$;
SELECT throws_ok($$SELECT pg_temp.set_status('pending')$$, '42501', NULL, 'and that is the end of it');
SELECT throws_ok($$SELECT pg_temp.set_status('cancelled')$$, '42501', NULL, 'for either side');

SELECT * FROM finish();
ROLLBACK;
