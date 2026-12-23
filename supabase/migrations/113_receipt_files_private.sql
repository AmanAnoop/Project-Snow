-- 113: receipt files are for the person who uploaded them and finance viewers.
--
-- The page checks this, but the storage rule only asked "in this chapter?",
-- so any member could list and open every receipt directly. This adds a
-- second condition; the chapter rule from 063 still applies.
-- Additive and safe to run twice.

CREATE OR REPLACE FUNCTION public.can_view_receipt_files(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- The same two permissions as app/api/reimbursements/signed-url.
  SELECT public.has_permission(public.storage_object_org_id(p_name), 'view_payments')
    OR public.has_permission(public.storage_object_org_id(p_name), 'manage_budget');
$$;
REVOKE ALL ON FUNCTION public.can_view_receipt_files(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_receipt_files(text) TO authenticated, service_role;

DROP POLICY IF EXISTS receipts_private_select ON storage.objects;
CREATE POLICY receipts_private_select ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    bucket_id <> 'receipts'
    OR COALESCE(owner::text, owner_id) = (SELECT auth.uid())::text
    OR public.can_view_receipt_files(name)
  );
