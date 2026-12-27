-- Carrying over suspensions from before suspended_at (migration 302).
-- 9 is the platform team. 1 to 6 have profiles; 7 is an ordinary member.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT * FROM no_plan();

INSERT INTO auth.users (id, email)
SELECT ('c3020000-0000-0000-0000-00000000010' || g)::uuid, 'gm302s-' || g || '@test.local' FROM generate_series(1, 9) g;
INSERT INTO organizations (id, name, type, invite_code, join_slug) VALUES
  ('c302bbbb-0000-0000-0000-000000000000', 'Carry over', 'fraternity', 'C302SUS1', 'c302-sus');
INSERT INTO org_members (org_id, user_id, role, status)
SELECT 'c302bbbb-0000-0000-0000-000000000000', ('c3020000-0000-0000-0000-00000000010' || g)::uuid, 'general_member', 'active' FROM generate_series(1, 7) g;
INSERT INTO greekmatch_profiles (user_id, org_id, display_name, paused, is_active)
SELECT ('c3020000-0000-0000-0000-00000000010' || g)::uuid, 'c302bbbb-0000-0000-0000-000000000000', 'P' || g,
  g IN (1, 2, 4), g NOT IN (1, 5)
FROM generate_series(1, 6) g;

CREATE FUNCTION pg_temp.person(n int) RETURNS uuid LANGUAGE sql AS $$
  SELECT ('c3020000-0000-0000-0000-00000000010' || n)::uuid;
$$;
-- A report about n, then what `actor` recorded doing about it.
CREATE FUNCTION pg_temp.record(n int, actor int, what text, days_ago int DEFAULT 0, with_report boolean DEFAULT true)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_report uuid := gen_random_uuid();
BEGIN
  IF with_report THEN
    INSERT INTO public.audit_logs (id, org_id, actor_id, action, resource_id)
    VALUES (v_report, 'c302bbbb-0000-0000-0000-000000000000', pg_temp.person(7), 'greekmatch_report', pg_temp.person(n)::text);
  END IF;
  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata, created_at)
  VALUES ('c302bbbb-0000-0000-0000-000000000000', pg_temp.person(actor), what, 'greekmatch_profiles', pg_temp.person(n)::text,
    jsonb_build_object('report_id', v_report), now() - make_interval(days => days_ago));
END;
$$;

DO $$ BEGIN
  PERFORM pg_temp.record(1, 9, 'greekmatch_profile_suspended');
  -- 2 only paused themselves: no record at all.
  -- 3 was suspended and later restored.
  PERFORM pg_temp.record(3, 9, 'greekmatch_profile_suspended', 2);
  PERFORM pg_temp.record(3, 9, 'greekmatch_profile_unsuspended', 1);
  -- 4: written by a member of the chapter, so it does not count.
  PERFORM pg_temp.record(4, 7, 'greekmatch_profile_suspended');
  -- 5: no report behind it.
  PERFORM pg_temp.record(5, 9, 'greekmatch_profile_suspended', 0, false);
  -- 6: a member's "restored" does not undo the platform team's word.
  PERFORM pg_temp.record(6, 9, 'greekmatch_profile_suspended', 1);
  PERFORM pg_temp.record(6, 7, 'greekmatch_profile_unsuspended');
END $$;

SELECT public.greekmatch_carry_over_suspensions();

SELECT is((SELECT string_agg(display_name, ',' ORDER BY display_name) FROM greekmatch_profiles
  WHERE suspended_at IS NOT NULL AND org_id = 'c302bbbb-0000-0000-0000-000000000000'), 'P1,P6',
  'only the platform team''s latest word, about a real report, carries over');
SELECT is((SELECT paused AND NOT is_active FROM greekmatch_profiles WHERE display_name = 'P1'), true,
  'carrying over changes nothing else');

-- Restoring, as the platform team does it.
UPDATE greekmatch_profiles SET suspended_at = NULL WHERE user_id = pg_temp.person(1);
SELECT is((SELECT paused FROM greekmatch_profiles WHERE display_name = 'P1'), true, 'a restored person keeps their pause');
SELECT is((SELECT is_active FROM greekmatch_profiles WHERE display_name = 'P1'), false, 'and their opt-out');
SELECT is((SELECT paused FROM greekmatch_profiles WHERE display_name = 'P2'), true, 'a person''s own pause is left alone');

SELECT ok(NOT has_function_privilege('authenticated', 'public.greekmatch_carry_over_suspensions()', 'EXECUTE'),
  'nobody signed in can run it');

SELECT * FROM finish();
ROLLBACK;
