-- Blocking ends the match. Neither person sees the other's profile, the match
-- or its messages again, and nothing more can be sent. Safe to run again.

-- Whether the caller may see this match of theirs. It gives no reason, and
-- answers only about the caller's own matches.
CREATE OR REPLACE FUNCTION public.greekmatch_match_visible(p_match uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.greekmatch_matches m
    WHERE m.id = p_match
      AND (SELECT auth.uid()) IN (m.user_a_id, m.user_b_id)
      AND NOT EXISTS (
        SELECT 1 FROM public.greekmatch_blocks b
        WHERE (b.blocker_id = m.user_a_id AND b.blocked_id = m.user_b_id)
           OR (b.blocker_id = m.user_b_id AND b.blocked_id = m.user_a_id))
  );
$$;
REVOKE ALL ON FUNCTION public.greekmatch_match_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.greekmatch_match_visible(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.greekmatch_block_ends_match()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.greekmatch_matches SET user_a_unmatched = true, user_b_unmatched = true
  WHERE user_a_id = LEAST(NEW.blocker_id, NEW.blocked_id) AND user_b_id = GREATEST(NEW.blocker_id, NEW.blocked_id);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_block_ends_match() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_greekmatch_block_ends_match ON public.greekmatch_blocks;
CREATE TRIGGER trg_greekmatch_block_ends_match AFTER INSERT OR UPDATE ON public.greekmatch_blocks
  FOR EACH ROW EXECUTE FUNCTION public.greekmatch_block_ends_match();

-- Matches already blocked end now.
UPDATE public.greekmatch_matches m SET user_a_unmatched = true, user_b_unmatched = true
WHERE (NOT m.user_a_unmatched OR NOT m.user_b_unmatched) AND EXISTS (
  SELECT 1 FROM public.greekmatch_blocks b
  WHERE (b.blocker_id = m.user_a_id AND b.blocked_id = m.user_b_id)
     OR (b.blocker_id = m.user_b_id AND b.blocked_id = m.user_a_id));

-- Read rules, replaced whatever their names: permissive rules add up.
DO $$
DECLARE pol record;
BEGIN
  FOR pol IN SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ('greekmatch_matches', 'greekmatch_messages')
      AND cmd = 'SELECT' AND permissive = 'PERMISSIVE'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END;
$$;
CREATE POLICY "gm_matches_parties" ON public.greekmatch_matches FOR SELECT
  USING ((SELECT auth.uid()) IN (user_a_id, user_b_id) AND public.greekmatch_match_visible(id));
-- A message is readable when its match is.
CREATE POLICY "gm_messages_select" ON public.greekmatch_messages FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.greekmatch_matches m WHERE m.id = greekmatch_messages.match_id));
