-- GreekMatch is for adults who are active members of a Greek chapter that has
-- it on. Age comes from a date of birth kept where only its owner and TouseOS
-- can read it. Someone who leaves, or whose chapter or the platform switches
-- GreekMatch off, stops being shown, liked or messaged. Safe to run again.

CREATE TABLE IF NOT EXISTS public.greekmatch_birthdates (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  birth_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.greekmatch_birthdates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.greekmatch_birthdates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.greekmatch_birthdates TO authenticated;
GRANT ALL ON public.greekmatch_birthdates TO service_role;
DROP POLICY IF EXISTS greekmatch_birthdates_own ON public.greekmatch_birthdates;
CREATE POLICY greekmatch_birthdates_own ON public.greekmatch_birthdates FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- Set once, by the person themselves. A mistake is put right by TouseOS.
CREATE OR REPLACE FUNCTION public.greekmatch_set_birth_date(p_birth_date date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF p_birth_date IS NULL OR p_birth_date > current_date - interval '18 years' OR p_birth_date < current_date - interval '100 years' THEN
    RAISE EXCEPTION 'You need to be 18 or older' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.greekmatch_birthdates (user_id, birth_date) VALUES (auth.uid(), p_birth_date)
  ON CONFLICT (user_id) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.greekmatch_birthdates WHERE user_id = auth.uid() AND birth_date = p_birth_date) THEN
    RAISE EXCEPTION 'Your date of birth is already saved' USING ERRCODE = '23505';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_set_birth_date(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.greekmatch_set_birth_date(date) TO authenticated;

-- The age on a profile is worked out, never typed. A profile cannot be shown
-- without a date of birth.
CREATE OR REPLACE FUNCTION public.greekmatch_set_age()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_end_user_session() THEN RETURN NEW; END IF;
  SELECT date_part('year', age(current_date, b.birth_date))::int INTO NEW.age
    FROM public.greekmatch_birthdates b WHERE b.user_id = NEW.user_id;
  IF NEW.age IS NULL AND NEW.is_active AND NOT NEW.paused THEN
    RAISE EXCEPTION 'Add your date of birth first' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_set_age() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_greekmatch_set_age ON public.greekmatch_profiles;
CREATE TRIGGER trg_greekmatch_set_age BEFORE INSERT OR UPDATE ON public.greekmatch_profiles
  FOR EACH ROW EXECUTE FUNCTION public.greekmatch_set_age();

-- May this person take part at all? Internal: it answers about anyone.
CREATE OR REPLACE FUNCTION public.greekmatch_eligible(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.greekmatch_profiles p
    JOIN public.greekmatch_birthdates b ON b.user_id = p.user_id
    JOIN public.organizations o ON o.id = p.org_id
    JOIN public.org_members m ON m.org_id = p.org_id AND m.user_id = p.user_id
    WHERE p.user_id = p_user_id
      AND p.is_active AND NOT p.paused AND p.suspended_at IS NULL
      AND b.birth_date <= current_date - interval '18 years'
      AND m.status::text = 'active'
      AND o.type::text IN ('fraternity', 'sorority')
      AND (o.settings -> 'platform_modules' ->> 'greekmatch') = 'true'
      AND NOT EXISTS (SELECT 1 FROM public.platform_settings s
        WHERE s.key = 'feature_flags' AND s.value ->> 'greekmatch' = 'false')
  );
$$;
REVOKE ALL ON FUNCTION public.greekmatch_eligible(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.greekmatch_eligible(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.greekmatch_has_active_profile(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (p_user_id = (SELECT auth.uid()) OR NOT public.is_end_user_session())
    AND public.greekmatch_eligible(p_user_id);
$$;

-- The one question behind seeing, liking and messaging someone.
CREATE OR REPLACE FUNCTION public.greekmatch_can_see(p_other uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_other <> (SELECT auth.uid())
    AND public.greekmatch_eligible((SELECT auth.uid()))
    AND public.greekmatch_eligible(p_other)
    AND NOT EXISTS (
      SELECT 1 FROM public.greekmatch_blocks b
      WHERE (b.blocker_id = (SELECT auth.uid()) AND b.blocked_id = p_other)
         OR (b.blocker_id = p_other AND b.blocked_id = (SELECT auth.uid()))
    );
$$;
REVOKE ALL ON FUNCTION public.greekmatch_can_see(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.greekmatch_can_see(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "gm_profiles_read" ON public.greekmatch_profiles;
CREATE POLICY "gm_profiles_read" ON public.greekmatch_profiles FOR SELECT
  USING (user_id = (SELECT auth.uid()) OR public.greekmatch_can_see(user_id));

DROP POLICY IF EXISTS "gm_interactions_own" ON public.greekmatch_interactions;
CREATE POLICY "gm_interactions_own" ON public.greekmatch_interactions FOR ALL
  USING (actor_id = (SELECT auth.uid()))
  WITH CHECK (
    actor_id = (SELECT auth.uid()) AND target_id <> (SELECT auth.uid())
    AND public.greekmatch_enabled_for((SELECT auth.uid()))
    AND (action NOT IN ('like', 'super_like') OR public.greekmatch_can_see(target_id))
  );

DROP POLICY IF EXISTS "gm_messages_insert" ON public.greekmatch_messages;
CREATE POLICY "gm_messages_insert" ON public.greekmatch_messages FOR INSERT
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.greekmatch_matches m
      WHERE m.id = greekmatch_messages.match_id
        AND (SELECT auth.uid()) IN (m.user_a_id, m.user_b_id)
        AND NOT m.user_a_unmatched AND NOT m.user_b_unmatched
        AND public.greekmatch_can_see(CASE WHEN m.user_a_id = (SELECT auth.uid()) THEN m.user_b_id ELSE m.user_a_id END)
    )
  );
