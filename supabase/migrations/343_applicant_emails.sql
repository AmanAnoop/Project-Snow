-- Emailing applicants their decision is each chapter's own choice, off until
-- someone who edits chapter settings turns it on. One statement changes that
-- one setting, so nothing else in the settings can be written over.
-- Safe to run again.

CREATE OR REPLACE FUNCTION public.set_applicant_emails(p_org_id uuid, p_on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_on IS NULL OR NOT public.has_permission(p_org_id, 'manage_org_settings') THEN
    RAISE EXCEPTION 'You don''t have permission to change this.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.organizations
  SET settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('email_applicants', p_on)
  WHERE id = p_org_id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_applicant_emails(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_applicant_emails(uuid, boolean) TO authenticated;
