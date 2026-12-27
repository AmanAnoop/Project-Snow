-- 325: a document's stored file opens for the people who can read the document.
--
-- The chapter-wide rule for stored files (063) asks whether someone is in the
-- chapter. A private document is for the people who keep the chapter's records
-- or manage documents (312), so its file, and the files of its older versions,
-- follow the same rule here. Other files in the bucket are not affected.
--
-- Older rows hold a full address or "storage:documents/..." instead of a path,
-- in either column. stored_file_path reads them all, the way the app does
-- (lib/supabase/private-files.ts), so they are protected the same.
-- Additive, safe to run twice.

-- The path inside a bucket, from a saved path, "storage:bucket/path" or an older full address. Null for anything else.
CREATE OR REPLACE FUNCTION public.stored_file_path(p_bucket text, p_stored text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v text := btrim(p_stored, E' \t\r\n');
  v_reference text := 'storage:' || p_bucket || '/';
BEGIN
  IF v ~* '^https?://' THEN
    v := substring(v FROM '^[^:]+://[^/]+/storage/v1/object/(?:public|sign|authenticated)/([^?#]+)');
    v := CASE WHEN left(v, length(p_bucket) + 1) = p_bucket || '/' THEN substr(v, length(p_bucket) + 2) END;
    IF v LIKE '%\%%' THEN
      SELECT convert_from(string_agg(CASE WHEN length(m[1]) = 3 THEN decode(substr(m[1], 2), 'hex') ELSE convert_to(m[1], 'UTF8') END, ''::bytea ORDER BY n), 'UTF8')
        INTO v FROM regexp_matches(v, '(%[0-9a-fA-F]{2}|.)', 'g') WITH ORDINALITY AS t(m, n);
    END IF;
  ELSIF v LIKE 'storage:%' THEN
    v := CASE WHEN left(v, length(v_reference)) = v_reference THEN substr(v, length(v_reference) + 1) END;
  END IF;
  RETURN CASE WHEN v = '' OR v ~ '(^|/)\.{0,2}(/|$)' THEN NULL ELSE v END;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$$;
-- It only reads the text it is given. The indexes below need it whenever a document is saved.
REVOKE ALL ON FUNCTION public.stored_file_path(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stored_file_path(text, text) TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS idx_documents_file ON public.documents (public.stored_file_path('documents', storage_path));
CREATE INDEX IF NOT EXISTS idx_documents_file_address ON public.documents (public.stored_file_path('documents', url));
CREATE INDEX IF NOT EXISTS idx_document_versions_file ON public.document_versions (public.stored_file_path('documents', storage_path));
CREATE INDEX IF NOT EXISTS idx_document_versions_file_address ON public.document_versions (public.stored_file_path('documents', url));

CREATE OR REPLACE FUNCTION public.can_open_document_file(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM (
      SELECT d.org_id FROM public.documents d
      WHERE d.is_private AND (public.stored_file_path('documents', d.storage_path) = p_name OR public.stored_file_path('documents', d.url) = p_name)
      UNION ALL
      SELECT d.org_id FROM public.document_versions v JOIN public.documents d ON d.id = v.document_id
      WHERE d.is_private AND (public.stored_file_path('documents', v.storage_path) = p_name OR public.stored_file_path('documents', v.url) = p_name)
    ) AS held
    WHERE held.org_id NOT IN (SELECT public.my_orgs_with(ARRAY['keep_member_records', 'manage_documents']::text[])));
$$;
REVOKE ALL ON FUNCTION public.can_open_document_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_open_document_file(text) TO authenticated, service_role;

DROP POLICY IF EXISTS document_files_select ON storage.objects;
CREATE POLICY document_files_select ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'documents' OR public.can_open_document_file(name));
