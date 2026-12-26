-- 291: a new document version is saved in one step.
--
-- The app moved the document forward and added the old version to its history
-- in two steps, so one could be saved without the other. Here both happen
-- together or not at all. The document is locked while they do, and the caller
-- says which version they are replacing: when someone else got there first the
-- answer is a conflict and nothing changes.
--
-- Access is has_permission(..., 'manage_documents'), a role or a seat held
-- today, for the document's own chapter. Additive, safe to run twice.

CREATE OR REPLACE FUNCTION public.save_document_version(
  p_document_id uuid,
  p_expected_version integer,
  p_storage_path text,
  p_url text,
  p_file_size_bytes integer,
  p_mime_type text
)
RETURNS public.documents LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_doc public.documents;
  v_version integer;
BEGIN
  SELECT * INTO v_doc FROM public.documents d WHERE d.id = p_document_id FOR UPDATE;
  -- The same answer for a document that isn't there and one that isn't theirs.
  IF NOT FOUND OR NOT coalesce(public.has_permission(v_doc.org_id, 'manage_documents'), false) THEN
    RAISE EXCEPTION 'We couldn''t find that document.' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_storage_path, '') NOT LIKE v_doc.org_id::text || '/_%' THEN
    RAISE EXCEPTION 'That file doesn''t belong to this chapter.' USING ERRCODE = 'P0001';
  END IF;

  v_version := coalesce(v_doc.version, 1);
  -- The same save sent again after a lost answer.
  IF v_doc.storage_path = p_storage_path AND v_version = p_expected_version + 1 THEN RETURN v_doc; END IF;
  IF p_expected_version IS DISTINCT FROM v_version THEN
    RAISE EXCEPTION 'Someone else saved a newer version. Reload to see it, then try again.' USING ERRCODE = 'PT409';
  END IF;

  INSERT INTO public.document_versions (document_id, version, storage_path, url, uploaded_by)
  VALUES (v_doc.id, v_version, v_doc.storage_path, coalesce(v_doc.url, ''), v_doc.uploaded_by);

  UPDATE public.documents d
     SET storage_path = p_storage_path, url = p_url, version = v_version + 1,
         file_size_bytes = p_file_size_bytes, mime_type = p_mime_type, uploaded_by = auth.uid()
   WHERE d.id = v_doc.id
  RETURNING * INTO v_doc;
  RETURN v_doc;
END;
$$;
REVOKE ALL ON FUNCTION public.save_document_version(uuid, integer, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_document_version(uuid, integer, text, text, integer, text) TO authenticated;
