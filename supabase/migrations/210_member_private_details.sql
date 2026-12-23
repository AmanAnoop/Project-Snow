-- 210: Private member details are no longer readable by every member.
--
-- Before: the read rule on member_profiles let every member of a chapter read
-- whole rows, including phone numbers, birthdays, emergency contacts and
-- officer notes.
--
-- After: signed-in people can read every column except those six. The member
-- themselves and the chapter's officers read them through
-- member_private_details() and my_member_profile(). Officer notes stay with
-- officers. The service role (server code) is unchanged.
--
-- Column privileges cannot be granted per row, so the six columns are taken
-- away from the whole `authenticated` role and handed back per row by the two
-- functions below.
--
-- NOTE for later migrations: a column added to member_profiles after this one
-- is NOT readable by signed-in people until it is granted, for example
--   GRANT SELECT (new_column) ON public.member_profiles TO authenticated;
--
-- Safe to run twice.

DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'member_profiles'
    AND c.column_name NOT IN (
      'phone', 'birthday', 'emergency_contact_name',
      'emergency_contact_phone', 'emergency_contact_relation', 'notes'
    );

  EXECUTE 'REVOKE SELECT ON public.member_profiles FROM anon';
  EXECUTE 'REVOKE SELECT ON public.member_profiles FROM authenticated';
  EXECUTE format('GRANT SELECT (%s) ON public.member_profiles TO authenticated', v_cols);
END
$$;

-- Private details for roster rows the caller may see: their own row, or every
-- row in a chapter where they are an officer. Officer notes only go to officers.
CREATE OR REPLACE FUNCTION public.member_private_details(
  p_org_id uuid,
  p_member_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  member_id uuid,
  phone text,
  birthday date,
  emergency_contact_name text,
  emergency_contact_phone text,
  emergency_contact_relation text,
  notes text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH me AS (
    SELECT (SELECT auth.uid()) AS uid,
           public.is_org_officer(p_org_id) AS officer
  )
  SELECT mp.id,
         mp.phone,
         mp.birthday,
         mp.emergency_contact_name,
         mp.emergency_contact_phone,
         mp.emergency_contact_relation,
         CASE WHEN me.officer THEN mp.notes END
  FROM public.member_profiles mp, me
  WHERE mp.org_id = p_org_id
    AND me.uid IS NOT NULL
    AND (p_member_ids IS NULL OR mp.id = ANY (p_member_ids))
    AND (
      me.officer
      OR (mp.user_id = me.uid AND public.is_org_member(p_org_id))
    );
$$;

-- The caller's own roster row with every column (officer notes left out unless
-- the caller is an officer). p_org_id NULL means "any chapter I belong to",
-- newest membership first.
CREATE OR REPLACE FUNCTION public.my_member_profile(p_org_id uuid DEFAULT NULL)
RETURNS SETOF public.member_profiles
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.member_profiles%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RETURN;
  END IF;

  SELECT mp.* INTO v_row
  FROM public.member_profiles mp
  JOIN public.org_members om
    ON om.org_id = mp.org_id AND om.user_id = mp.user_id
  WHERE mp.user_id = (SELECT auth.uid())
    AND om.status::text NOT IN ('removed', 'pending_invite')
    AND (p_org_id IS NULL OR mp.org_id = p_org_id)
  ORDER BY om.joined_at DESC NULLS LAST
  LIMIT 1;

  IF v_row.id IS NULL THEN
    RETURN;
  END IF;

  IF NOT public.is_org_officer(v_row.org_id) THEN
    v_row.notes := NULL;
  END IF;

  RETURN NEXT v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.member_private_details(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_member_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_private_details(uuid, uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_member_profile(uuid) TO authenticated, service_role;
