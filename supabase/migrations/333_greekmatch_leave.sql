-- Deleting, keeping for a report, and resuming in GreekMatch. "Delete": matches
-- end, and the profile and what the person sent are removed. While a report
-- about them is open, their messages and photos stay for it, and the person is
-- told nothing different: only the server decides and only the server can see.
-- A suspended profile is emptied rather than removed, so leaving does not lift
-- the suspension. Blocks and reports they made stay, and so does the date of
-- birth, which is set once. Safe to run again.

CREATE OR REPLACE FUNCTION public.greekmatch_report_open(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.audit_logs a
    WHERE a.action = 'greekmatch_report' AND a.resource_id = p_user::text
      AND coalesce(a.metadata ->> 'status', 'open') = 'open');
$$;
REVOKE ALL ON FUNCTION public.greekmatch_report_open(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.greekmatch_report_open(uuid) TO service_role;

-- For the server only, for the person it has signed in. Returns true when their
-- photo files must be kept.
CREATE OR REPLACE FUNCTION public.greekmatch_leave(p_user uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_keep boolean := public.greekmatch_report_open(p_user);
BEGIN
  -- Their own side only, which ends the match (migration 323).
  UPDATE public.greekmatch_matches SET user_a_unmatched = user_a_unmatched OR user_a_id = p_user,
    user_b_unmatched = user_b_unmatched OR user_b_id = p_user
  WHERE p_user IN (user_a_id, user_b_id);
  IF NOT v_keep THEN
    DELETE FROM public.greekmatch_messages WHERE sender_id = p_user;
  END IF;
  DELETE FROM public.greekmatch_interactions WHERE actor_id = p_user AND action NOT IN ('block', 'report');

  UPDATE public.greekmatch_profiles SET display_name = 'Removed', age = NULL, bio = NULL, photos = '{}',
    major = NULL, graduation_year = NULL, interests = '{}', gender = NULL, interested_in = '{}',
    show_org_name = false, show_full_name = false, is_active = false
  WHERE user_id = p_user AND suspended_at IS NOT NULL;
  DELETE FROM public.greekmatch_profiles WHERE user_id = p_user AND suspended_at IS NULL;
  RETURN v_keep;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_leave(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.greekmatch_leave(uuid) TO service_role;

-- Resume, only for someone who may take part; otherwise nothing changes.
CREATE OR REPLACE FUNCTION public.greekmatch_resume()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_me uuid := auth.uid();
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  -- is_active too: the old "opt out" switched that off.
  UPDATE public.greekmatch_profiles SET paused = false, is_active = true WHERE user_id = v_me;
  IF NOT public.greekmatch_eligible(v_me) THEN
    RAISE EXCEPTION 'GreekMatch is not open to you right now' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_resume() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.greekmatch_resume() TO authenticated;

-- Photo files are read through short-lived links and removed by the server.
DROP POLICY IF EXISTS "greekmatch_files_hidden" ON storage.objects;
CREATE POLICY "greekmatch_files_hidden" ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated, anon
  USING (NOT (bucket_id = 'photos' AND split_part(name, '/', 1) = 'greekmatch'));
DROP POLICY IF EXISTS "greekmatch_files_removed_by_server" ON storage.objects;
CREATE POLICY "greekmatch_files_removed_by_server" ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated, anon
  USING (NOT (bucket_id = 'photos' AND split_part(name, '/', 1) = 'greekmatch'));
