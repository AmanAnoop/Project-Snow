-- 218: Private member details are no longer readable by every member.
--
-- Before: the read rule on member_profiles let every member of a chapter read
-- whole rows, including phone numbers, birthdays, emergency contacts and
-- officer notes.
--
-- After: signed-in people can read every column except those six. The member
-- themselves and the chapter's officers read them through
-- member_private_details() and my_member_profile() (migration 210). Officer
-- notes stay with officers. The service role (server code) is unchanged.
--
-- Column privileges cannot be granted per row, so the six columns are taken
-- away from the whole `authenticated` role and handed back per row by the two
-- functions.
--
-- Merge only after every screen and database function that reads these
-- columns, or uses select("*"), with a signed-in client has switched (see the
-- pull request). They fail with "permission denied" otherwise.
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

