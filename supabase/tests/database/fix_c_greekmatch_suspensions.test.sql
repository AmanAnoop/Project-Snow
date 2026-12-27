-- Carrying over suspensions from before suspended_at (migration 302).
-- 8 and 9 are the platform team (9 also belongs to the chapter); 10 uses a
-- team address without having confirmed it. 1 to 6 have profiles; 7 is an
-- ordinary member.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

CREATE FUNCTION pg_temp.person(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('c3020000-0000-0000-0000-0000000001' || lpad(n::text, 2, '0'))::uuid;
$$;
INSERT INTO auth.users (id, email, email_confirmed_at)
SELECT pg_temp.person(g), 'gm302s-' || g || '@test.local', CASE WHEN g <> 10 THEN now() END FROM generate_series(1, 10) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c302bbbb-0000-0000-0000-000000000000', 'Carry over', 'fraternity', 'C302SUS1', 'c302-sus');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c302bbbb-0000-0000-0000-000000000000', pg_temp.person(g), 'general_member', 'active'
FROM unnest(ARRAY[1, 2, 3, 4, 5, 6, 7, 9]) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name, paused, is_active)
SELECT pg_temp.person(g), 'c302bbbb-0000-0000-0000-000000000000', 'P' || g, g IN (1, 2, 4), g NOT IN (1, 5)
FROM generate_series(1, 6) g;

CREATE FUNCTION pg_temp.record(n int, actor int, what text, days_ago int DEFAULT 0)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, created_at)
  VALUES ('c302bbbb-0000-0000-0000-000000000000', pg_temp.person(actor), what, 'greekmatch_profiles',
    pg_temp.person(n)::text, now() - make_interval(days => days_ago));
$$;

DO $$ BEGIN
  PERFORM pg_temp.record(1, 8, 'greekmatch_profile_suspended');
  -- 2 only paused themselves: no record at all.
  -- 3 was suspended and later restored.
  PERFORM pg_temp.record(3, 8, 'greekmatch_profile_suspended', 2);
  PERFORM pg_temp.record(3, 8, 'greekmatch_profile_unsuspended', 1);
  -- 4: written by an ordinary member.
  PERFORM pg_temp.record(4, 7, 'greekmatch_profile_suspended');
  -- 5: written from an unconfirmed address.
  PERFORM pg_temp.record(5, 10, 'greekmatch_profile_suspended');
  -- 6: by a team member who belongs to the chapter; a member's "restored" after it.
  PERFORM pg_temp.record(6, 9, 'greekmatch_profile_suspended', 1);
  PERFORM pg_temp.record(6, 7, 'greekmatch_profile_unsuspended');
END $$;

-- Membership has changed since the decisions.
UPDATE org_members SET status = 'removed' WHERE user_id = pg_temp.person(9);
INSERT INTO org_members (org_id, user_id, role, status)
VALUES ('c302bbbb-0000-0000-0000-000000000000', pg_temp.person(8), 'general_member', 'active');

SELECT public.greekmatch_carry_over_suspensions(ARRAY['GM302S-8@test.local', 'gm302s-9@test.local', 'gm302s-10@test.local']);

SELECT is((SELECT string_agg(display_name, ',' ORDER BY display_name) FROM greekmatch_profiles
  WHERE suspended_at IS NOT NULL AND org_id = 'c302bbbb-0000-0000-0000-000000000000'), 'P1,P6',
  'only the platform team''s latest decision carries over, member or not');
SELECT is((SELECT paused AND NOT is_active FROM greekmatch_profiles WHERE display_name = 'P1'), true,
  'carrying over changes nothing else');

-- Restoring, as the platform team does it.
UPDATE greekmatch_profiles SET suspended_at = NULL WHERE user_id = pg_temp.person(1);
SELECT is((SELECT paused FROM greekmatch_profiles WHERE display_name = 'P1'), true, 'a restored person keeps their pause');
SELECT is((SELECT is_active FROM greekmatch_profiles WHERE display_name = 'P1'), false, 'and their opt-out');
SELECT is((SELECT paused FROM greekmatch_profiles WHERE display_name = 'P2'), true, 'a person''s own pause is left alone');

SELECT ok(NOT has_function_privilege('authenticated', 'public.greekmatch_carry_over_suspensions(text[])', 'EXECUTE'),
  'nobody signed in can run it');

SELECT * FROM finish();
ROLLBACK;
