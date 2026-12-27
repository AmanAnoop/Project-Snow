-- Who is put in front of whom: the same campus, each inside the other's
-- choices of gender and age, and someone from your own chapter only if you
-- both allow it. This decides discovery and new likes. An existing match is
-- not cut off by a changed choice. Safe to run again.

-- Does what x asked for include a person of this gender and age?
CREATE OR REPLACE FUNCTION public.greekmatch_wants(p_interested text[], p_min int, p_max int, p_gender text, p_age int)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_age BETWEEN coalesce(p_min, 18) AND coalesce(p_max, 30)
    AND (
      'everyone' = ANY (p_interested)
      OR CASE p_gender
        WHEN 'man' THEN 'men' = ANY (p_interested)
        WHEN 'woman' THEN 'women' = ANY (p_interested)
        WHEN 'nonbinary' THEN 'nonbinary people' = ANY (p_interested)
        ELSE false
      END
    );
$$;
REVOKE ALL ON FUNCTION public.greekmatch_wants(text[], int, int, text, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.greekmatch_suits(p_other uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.greekmatch_can_see(p_other) AND EXISTS (
    SELECT 1
    FROM public.greekmatch_profiles me
    JOIN public.greekmatch_profiles them ON them.user_id = p_other
    JOIN public.greekmatch_birthdates my_born ON my_born.user_id = me.user_id
    JOIN public.greekmatch_birthdates their_born ON their_born.user_id = them.user_id
    JOIN public.organizations mine ON mine.id = me.org_id
    JOIN public.organizations theirs ON theirs.id = them.org_id
    WHERE me.user_id = (SELECT auth.uid())
      AND nullif(lower(btrim(mine.campus)), '') = nullif(lower(btrim(theirs.campus)), '')
      AND (me.org_id <> them.org_id OR (coalesce(me.same_org_ok, false) AND coalesce(them.same_org_ok, false)))
      AND public.greekmatch_wants(me.interested_in, me.min_age, me.max_age, them.gender,
        date_part('year', age(current_date, their_born.birth_date))::int)
      AND public.greekmatch_wants(them.interested_in, them.min_age, them.max_age, me.gender,
        date_part('year', age(current_date, my_born.birth_date))::int)
  );
$$;
REVOKE ALL ON FUNCTION public.greekmatch_suits(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.greekmatch_suits(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.greekmatch_cards(p_ids uuid[] DEFAULT NULL, p_limit int DEFAULT 40)
RETURNS TABLE (user_id uuid, display_name text, age int, bio text, photos text[], major text,
  graduation_year int, interests text[], show_org_name boolean, org_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.user_id,
    CASE WHEN p.show_full_name THEN coalesce(nullif(btrim(account.full_name), ''), p.display_name) ELSE p.display_name END,
    date_part('year', age(current_date, born.birth_date))::int, p.bio, p.photos, p.major, p.graduation_year, p.interests,
    coalesce(p.show_org_name, false),
    CASE WHEN p.show_org_name THEN o.name END
  FROM public.greekmatch_profiles p
  JOIN public.organizations o ON o.id = p.org_id
  LEFT JOIN public.profiles account ON account.id = p.user_id
  LEFT JOIN public.greekmatch_birthdates born ON born.user_id = p.user_id
  WHERE CASE WHEN p_ids IS NULL
      THEN public.greekmatch_suits(p.user_id) AND NOT EXISTS (SELECT 1 FROM public.greekmatch_interactions i
        WHERE i.actor_id = (SELECT auth.uid()) AND i.target_id = p.user_id)
      -- A match keeps its card across campuses and changed choices.
      ELSE p.user_id = ANY (p_ids) AND public.greekmatch_can_see(p.user_id) AND EXISTS (
        SELECT 1 FROM public.greekmatch_matches m
        WHERE NOT m.user_a_unmatched AND NOT m.user_b_unmatched
          AND m.user_a_id = least(p.user_id, (SELECT auth.uid()))
          AND m.user_b_id = greatest(p.user_id, (SELECT auth.uid()))) END
  ORDER BY p.opted_in_at, p.user_id
  LIMIT greatest(1, least(coalesce(p_limit, 40), 100));
$$;

DROP POLICY IF EXISTS "gm_interactions_own" ON public.greekmatch_interactions;
CREATE POLICY "gm_interactions_own" ON public.greekmatch_interactions FOR ALL
  USING (actor_id = (SELECT auth.uid()))
  WITH CHECK (
    actor_id = (SELECT auth.uid()) AND target_id <> (SELECT auth.uid())
    AND public.greekmatch_enabled_for((SELECT auth.uid()))
    AND (action NOT IN ('like', 'super_like') OR public.greekmatch_suits(target_id))
  );
