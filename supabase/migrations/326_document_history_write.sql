-- 326: a document's history is written by the people who manage documents.
--
-- Everyone who can read a document still reads its history. Adding, changing
-- and removing a version asks for the permissions that change the document
-- itself (312). save_document_version (291) is how the app does it.
-- Additive, safe to run twice.
DROP POLICY IF EXISTS document_versions_org ON public.document_versions;
DROP POLICY IF EXISTS document_versions_select ON public.document_versions;
CREATE POLICY document_versions_select ON public.document_versions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.documents d WHERE d.id = document_versions.document_id));

DROP POLICY IF EXISTS document_versions_write ON public.document_versions;
CREATE POLICY document_versions_write ON public.document_versions FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.documents d WHERE d.id = document_versions.document_id
    AND d.org_id IN (SELECT public.my_orgs_with(ARRAY['keep_member_records', 'manage_documents']::text[]))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.documents d WHERE d.id = document_versions.document_id
    AND d.org_id IN (SELECT public.my_orgs_with(ARRAY['keep_member_records', 'manage_documents']::text[]))));

-- Older rows without a path: rebuild it from the address that was saved. One
-- with escaped characters is read from its address when it is opened.
UPDATE public.document_versions
   SET storage_path = substring(url FROM '/storage/v1/object/(?:public|sign|authenticated)/documents/([^?%]+)$')
 WHERE btrim(storage_path) = '' AND url ~ '/storage/v1/object/(public|sign|authenticated)/documents/[^?%]+$';
