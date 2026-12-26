-- 230: a member submits a form only as themselves.
--
-- The response must carry the person's own roster row, in the chapter the form
-- belongs to. Public form links are saved by the server and are unchanged.
-- Officers read their own chapter's responses, as before. Safe to run twice.

DO $$
DECLARE
  pol record;
BEGIN
  -- Migrations 077 and 084 may have renamed or merged the write policies.
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'form_responses'
      AND permissive = 'PERMISSIVE' AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.form_responses', pol.policyname);
  END LOOP;
END;
$$;

CREATE POLICY form_responses_insert_own ON public.form_responses FOR INSERT TO authenticated
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.forms f
    WHERE f.id = form_responses.form_id
      AND public.is_org_member(f.org_id)
      AND public.is_own_member_profile(form_responses.member_id, f.org_id)
  ));
