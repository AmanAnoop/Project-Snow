-- What one person may see of another is a card, built by the database. Rows of
-- other people's profiles can no longer be read: they held choices and settings
-- that are private, and names a person had chosen to hide. Safe to run again.

-- With no ids: people the caller has not answered yet, oldest first, a page at
-- a time. With ids: the cards of those the caller is matched with. Either way
-- only people the caller may see (greekmatch_can_see), with today's age.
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
      THEN NOT EXISTS (SELECT 1 FROM public.greekmatch_interactions i
        WHERE i.actor_id = (SELECT auth.uid()) AND i.target_id = p.user_id)
      ELSE p.user_id = ANY (p_ids) AND EXISTS (SELECT 1 FROM public.greekmatch_matches m
        WHERE NOT m.user_a_unmatched AND NOT m.user_b_unmatched
          AND m.user_a_id = least(p.user_id, (SELECT auth.uid()))
          AND m.user_b_id = greatest(p.user_id, (SELECT auth.uid()))) END
    AND public.greekmatch_can_see(p.user_id)
  ORDER BY p.opted_in_at, p.user_id
  LIMIT greatest(1, least(coalesce(p_limit, 40), 100));
$$;
REVOKE ALL ON FUNCTION public.greekmatch_cards(uuid[], int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.greekmatch_cards(uuid[], int) TO authenticated;

DROP POLICY IF EXISTS "gm_profiles_read" ON public.greekmatch_profiles;
CREATE POLICY "gm_profiles_read" ON public.greekmatch_profiles FOR SELECT
  USING (user_id = (SELECT auth.uid()));
