-- "Delete" in GreekMatch: matches end, and the profile and what the person
-- sent are removed. While a report about them is open, their messages and
-- photos stay for it. A suspended profile is emptied rather than removed, so
-- leaving does not lift the suspension. Blocks and reports they made stay, and
-- so does the date of birth, which is set once. Safe to run again.

-- Returns true when the person's photo files must be kept for an open report.
CREATE OR REPLACE FUNCTION public.greekmatch_leave()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_me uuid := auth.uid();
  v_keep boolean;
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  v_keep := EXISTS (SELECT 1 FROM public.audit_logs a
    WHERE a.action = 'greekmatch_report' AND a.resource_id = v_me::text
      AND coalesce(a.metadata ->> 'status', 'open') = 'open');

  -- Their own side only, which ends the match (migration 323).
  UPDATE public.greekmatch_matches SET user_a_unmatched = user_a_unmatched OR user_a_id = v_me,
    user_b_unmatched = user_b_unmatched OR user_b_id = v_me
  WHERE v_me IN (user_a_id, user_b_id);
  IF NOT v_keep THEN
    DELETE FROM public.greekmatch_messages WHERE sender_id = v_me;
  END IF;
  DELETE FROM public.greekmatch_interactions WHERE actor_id = v_me AND action NOT IN ('block', 'report');

  UPDATE public.greekmatch_profiles SET display_name = 'Removed', age = NULL, bio = NULL, photos = '{}',
    major = NULL, graduation_year = NULL, interests = '{}', gender = NULL, interested_in = '{}',
    show_org_name = false, show_full_name = false, is_active = false
  WHERE user_id = v_me AND suspended_at IS NOT NULL;
  DELETE FROM public.greekmatch_profiles WHERE user_id = v_me AND suspended_at IS NULL;
  RETURN v_keep;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_leave() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.greekmatch_leave() TO authenticated;
