-- 325: a document's stored file opens for the people who can read the document.
--
-- The chapter-wide rule for stored files (063) asks whether someone is in the
-- chapter. A private document is for the people who keep the chapter's records
-- or manage documents (312), so its file, and the files of its older versions,
-- follow the same rule here. Other files in the bucket are not affected.
-- Additive, safe to run twice.
CREATE INDEX IF NOT EXISTS idx_documents_storage_path ON public.documents(storage_path);
CREATE INDEX IF NOT EXISTS idx_document_versions_storage_path ON public.document_versions(storage_path);

CREATE OR REPLACE FUNCTION public.can_open_document_file(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM (
      SELECT d.org_id FROM public.documents d WHERE d.storage_path = p_name AND d.is_private
      UNION ALL
      SELECT d.org_id FROM public.document_versions v JOIN public.documents d ON d.id = v.document_id
      WHERE v.storage_path = p_name AND d.is_private
    ) AS held
    WHERE held.org_id NOT IN (SELECT public.my_orgs_with(ARRAY['keep_member_records', 'manage_documents']::text[])));
$$;
REVOKE ALL ON FUNCTION public.can_open_document_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_open_document_file(text) TO authenticated, service_role;

DROP POLICY IF EXISTS document_files_select ON storage.objects;
CREATE POLICY document_files_select ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'documents' OR public.can_open_document_file(name));
