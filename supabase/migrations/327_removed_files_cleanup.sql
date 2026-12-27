-- 327: removing a photo or document also removes its stored file.
--
-- When a record goes, by itself or with its album, document or chapter, its
-- file is added to a queue in the same transaction. The server empties the
-- queue right away, and a scheduled job retries what was left. A file that any
-- other record still uses is taken off the queue and stays.
--
-- Covers photos, documents with every version, brand files and files attached
-- to tasks. Only records removed from now on. Additive, safe to run twice.
CREATE TABLE IF NOT EXISTS public.stored_file_cleanup (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bucket text NOT NULL CHECK (bucket IN ('photos', 'documents')),
  path text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  UNIQUE (bucket, path)
);
CREATE INDEX IF NOT EXISTS idx_stored_file_cleanup_next ON public.stored_file_cleanup(next_try_at);
ALTER TABLE public.stored_file_cleanup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stored_file_cleanup FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.stored_file_cleanup IS 'Files whose record is gone. Read and written only through claim_removed_files() and finish_removed_file().';

-- The path inside a bucket, from a saved path, "storage:bucket/path" or an older full address. Null for anything else.
CREATE OR REPLACE FUNCTION public.stored_file_path(p_bucket text, p_stored text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  v text := btrim(p_stored);
BEGIN
  IF v LIKE 'http%' THEN
    v := substring(v FROM '^https?://[^/]+/storage/v1/object/(?:public|sign|authenticated)/' || p_bucket || '/([^?#]+)');
    IF v LIKE '%\%%' THEN
      SELECT convert_from(string_agg(CASE WHEN length(m[1]) = 3 THEN decode(substr(m[1], 2), 'hex') ELSE convert_to(m[1], 'UTF8') END, ''::bytea ORDER BY n), 'UTF8')
        INTO v FROM regexp_matches(v, '(%[0-9a-fA-F]{2}|.)', 'g') WITH ORDINALITY AS t(m, n);
    END IF;
  ELSIF v LIKE 'storage:%' THEN
    v := CASE WHEN left(v, length('storage:' || p_bucket || '/')) = 'storage:' || p_bucket || '/' THEN substr(v, length('storage:' || p_bucket || '/') + 1) END;
  END IF;
  RETURN CASE WHEN v = '' OR v ~ '(^|/)\.{0,2}(/|$)' THEN NULL ELSE v END;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END;
$$;

-- Whether any record still points at the file.
CREATE OR REPLACE FUNCTION public.stored_file_in_use(p_bucket text, p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH chapter AS (SELECT public.storage_object_org_id(p_path) AS id)
  SELECT EXISTS (
    SELECT 1 FROM chapter c, LATERAL (
      SELECT x.storage_path FROM public.documents x WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT x.url FROM public.documents x WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT unnest(ARRAY[v.storage_path, v.url]) FROM public.document_versions v JOIN public.documents x ON x.id = v.document_id WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT x.file_url FROM public.social_assets x WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT unnest(x.attachment_urls) FROM public.tasks x WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT x.proof_url FROM public.risk_checklist_items x WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT x.url FROM public.greek_trip_documents x JOIN public.greek_travel_trips t ON t.id = x.trip_id WHERE t.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT x.document_url FROM public.sports_waivers x WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT unnest(x.document_urls) FROM public.sports_injuries x WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT unnest(x.document_urls) FROM public.transition_binders x WHERE x.org_id = c.id AND p_bucket = 'documents'
      UNION ALL SELECT unnest(ARRAY[x.storage_path, x.url, x.thumbnail_url]) FROM public.photos x WHERE x.org_id = c.id AND p_bucket = 'photos'
      UNION ALL SELECT x.cover_url FROM public.photo_albums x WHERE x.org_id = c.id AND p_bucket = 'photos'
      UNION ALL SELECT x.cover_image_url FROM public.events x WHERE x.org_id = c.id AND p_bucket = 'photos'
      UNION ALL SELECT x.path FROM public.maintenance_photos x WHERE x.org_id = c.id AND p_bucket = 'photos'
      UNION ALL SELECT x.photo_url FROM public.maintenance_requests x WHERE x.org_id = c.id AND p_bucket = 'photos'
      UNION ALL SELECT x.proof_storage_path FROM public.point_requests x WHERE x.org_id = c.id AND p_bucket = 'photos'
      UNION ALL SELECT x.preview_storage_path FROM public.chat_screenshot_alerts x WHERE x.org_id = c.id AND p_bucket = 'photos'
      UNION ALL SELECT x.image_url FROM public.yearbook_sections x WHERE x.org_id = c.id
      UNION ALL SELECT x.image_url FROM public.chat_rooms x WHERE x.org_id = c.id
      UNION ALL SELECT x.attachment_url FROM public.chat_messages x WHERE x.org_id = c.id AND x.attachment_url IS NOT NULL
    ) AS held(stored)
    WHERE held.stored IS NOT NULL AND public.stored_file_path(p_bucket, held.stored) = p_path);
$$;

-- Only a file in the record's own chapter folder is ever queued.
CREATE OR REPLACE FUNCTION public.queue_removed_file(p_org uuid, p_bucket text, p_stored text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.stored_file_cleanup (bucket, path)
  SELECT p_bucket, f.path FROM (SELECT public.stored_file_path(p_bucket, p_stored) AS path) f
  WHERE f.path IS NOT NULL AND public.storage_object_org_id(f.path) = p_org
  ON CONFLICT (bucket, path) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION public.queue_files_of_removed_row()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_org uuid;
  v_kept text[] := '{}';
BEGIN
  IF TG_TABLE_NAME = 'photos' THEN
    PERFORM public.queue_removed_file(OLD.org_id, 'photos', f) FROM unnest(ARRAY[OLD.storage_path, OLD.url, OLD.thumbnail_url]) AS f;
  ELSIF TG_TABLE_NAME = 'documents' THEN
    -- Before the document goes, while its versions are still there.
    PERFORM public.queue_removed_file(OLD.org_id, 'documents', coalesce(public.stored_file_path('documents', OLD.storage_path), OLD.url));
    PERFORM public.queue_removed_file(OLD.org_id, 'documents', coalesce(public.stored_file_path('documents', v.storage_path), v.url))
      FROM public.document_versions v WHERE v.document_id = OLD.id;
  ELSIF TG_TABLE_NAME = 'document_versions' THEN
    -- Empty when the whole document is going: those files are already queued.
    SELECT d.org_id INTO v_org FROM public.documents d WHERE d.id = OLD.document_id;
    IF v_org IS NOT NULL THEN
      PERFORM public.queue_removed_file(v_org, 'documents', coalesce(public.stored_file_path('documents', OLD.storage_path), OLD.url));
    END IF;
  ELSIF TG_TABLE_NAME = 'social_assets' THEN
    PERFORM public.queue_removed_file(OLD.org_id, 'documents', OLD.file_url);
  ELSIF TG_TABLE_NAME = 'tasks' THEN
    IF TG_OP = 'UPDATE' THEN
      SELECT coalesce(array_agg(public.stored_file_path('documents', f)), '{}') INTO v_kept FROM unnest(NEW.attachment_urls) AS f;
    END IF;
    -- Many people can edit a task, so only files uploaded to this task count.
    PERFORM public.queue_removed_file(OLD.org_id, 'documents', f.path)
      FROM (SELECT public.stored_file_path('documents', a) AS path FROM unnest(OLD.attachment_urls) AS a) f
      WHERE f.path LIKE OLD.org_id::text || '/tasks/' || OLD.id::text || '/%' AND f.path <> ALL (v_kept);
  END IF;
  IF TG_WHEN = 'BEFORE' THEN RETURN OLD; END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS photos_queue_removed_files ON public.photos;
CREATE TRIGGER photos_queue_removed_files AFTER DELETE ON public.photos FOR EACH ROW EXECUTE FUNCTION public.queue_files_of_removed_row();
DROP TRIGGER IF EXISTS documents_queue_removed_files ON public.documents;
CREATE TRIGGER documents_queue_removed_files BEFORE DELETE ON public.documents FOR EACH ROW EXECUTE FUNCTION public.queue_files_of_removed_row();
DROP TRIGGER IF EXISTS document_versions_queue_removed_files ON public.document_versions;
CREATE TRIGGER document_versions_queue_removed_files AFTER DELETE ON public.document_versions FOR EACH ROW EXECUTE FUNCTION public.queue_files_of_removed_row();
DROP TRIGGER IF EXISTS social_assets_queue_removed_files ON public.social_assets;
CREATE TRIGGER social_assets_queue_removed_files AFTER DELETE ON public.social_assets FOR EACH ROW EXECUTE FUNCTION public.queue_files_of_removed_row();
DROP TRIGGER IF EXISTS tasks_queue_removed_files ON public.tasks;
CREATE TRIGGER tasks_queue_removed_files AFTER DELETE OR UPDATE OF attachment_urls ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.queue_files_of_removed_row();

-- Hands out files to remove, a few at a time. Each comes back later if it isn't
-- finished: after an hour, then two, four and so on, up to a day.
CREATE OR REPLACE FUNCTION public.claim_removed_files(p_limit integer DEFAULT 50)
RETURNS TABLE (id bigint, bucket text, path text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
BEGIN
  -- Still used by another record, so it stays.
  DELETE FROM public.stored_file_cleanup q WHERE q.id IN (
    SELECT due.id FROM (
      SELECT c.id, c.bucket, c.path FROM public.stored_file_cleanup c
      WHERE c.next_try_at <= now() ORDER BY c.id LIMIT p_limit FOR UPDATE SKIP LOCKED) AS due
    WHERE public.stored_file_in_use(due.bucket, due.path));
  RETURN QUERY
  UPDATE public.stored_file_cleanup q
  SET attempts = q.attempts + 1, next_try_at = now() + LEAST(interval '1 hour' * power(2, LEAST(q.attempts, 5)), interval '1 day')
  WHERE q.id IN (
    SELECT c.id FROM public.stored_file_cleanup c
    WHERE c.next_try_at <= now() AND NOT public.stored_file_in_use(c.bucket, c.path)
    ORDER BY c.id LIMIT p_limit FOR UPDATE SKIP LOCKED)
  RETURNING q.id, q.bucket, q.path;
END;
$$;

-- The file is gone, or why it isn't.
CREATE OR REPLACE FUNCTION public.finish_removed_file(p_id bigint, p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_error IS NULL THEN
    DELETE FROM public.stored_file_cleanup WHERE id = p_id;
  ELSE
    UPDATE public.stored_file_cleanup SET last_error = left(p_error, 300) WHERE id = p_id;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.stored_file_path(text, text), public.stored_file_in_use(text, text), public.queue_removed_file(uuid, text, text),
  public.queue_files_of_removed_row(), public.claim_removed_files(integer), public.finish_removed_file(bigint, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_removed_files(integer), public.finish_removed_file(bigint, text) TO service_role;

-- The rule from 325, and a file whose record is gone opens for nobody while it waits to be removed.
CREATE OR REPLACE FUNCTION public.can_open_document_file(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM (
      SELECT d.org_id FROM public.documents d WHERE d.storage_path = p_name AND d.is_private
      UNION ALL
      SELECT d.org_id FROM public.document_versions v JOIN public.documents d ON d.id = v.document_id
      WHERE v.storage_path = p_name AND d.is_private
    ) AS held
    WHERE held.org_id NOT IN (SELECT public.my_orgs_with(ARRAY['keep_member_records', 'manage_documents']::text[])))
  AND NOT EXISTS (
    SELECT 1 FROM public.stored_file_cleanup q
    WHERE q.bucket = 'documents' AND q.path = p_name AND NOT public.stored_file_in_use('documents', p_name));
$$;
