-- GreekMatch photos are put in place by the server, which first strips what
-- they carry besides the picture. A signed-in person can still see and delete
-- their own files, but cannot add or replace one, and a profile can list only
-- files that are there in their own folder. Safe to run again.

DROP POLICY IF EXISTS "greekmatch_files_by_server" ON storage.objects;
CREATE POLICY "greekmatch_files_by_server" ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated, anon
  WITH CHECK (NOT (bucket_id = 'photos' AND split_part(name, '/', 1) = 'greekmatch'));
DROP POLICY IF EXISTS "greekmatch_files_unchanged" ON storage.objects;
CREATE POLICY "greekmatch_files_unchanged" ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated, anon
  USING (NOT (bucket_id = 'photos' AND split_part(name, '/', 1) = 'greekmatch'))
  WITH CHECK (NOT (bucket_id = 'photos' AND split_part(name, '/', 1) = 'greekmatch'));

-- Entries already listed stay; only what is being added is checked.
CREATE OR REPLACE FUNCTION public.greekmatch_check_photos()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.is_end_user_session() AND EXISTS (
    SELECT 1 FROM unnest(NEW.photos) AS added(path)
    WHERE (TG_OP = 'INSERT' OR NOT (added.path = ANY (coalesce(OLD.photos, '{}'))))
      AND NOT (
        added.path LIKE 'greekmatch/' || NEW.user_id::text || '/%'
        AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'photos' AND o.name = added.path))
  ) THEN
    RAISE EXCEPTION 'Add photos from your GreekMatch profile' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_check_photos() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_greekmatch_check_photos ON public.greekmatch_profiles;
CREATE TRIGGER trg_greekmatch_check_photos BEFORE INSERT OR UPDATE OF photos ON public.greekmatch_profiles
  FOR EACH ROW EXECUTE FUNCTION public.greekmatch_check_photos();
