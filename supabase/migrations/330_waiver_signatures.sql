-- 330: a waiver is signed by the player, or it is a paper copy that says who recorded it.
--
--   source            'member': the player signed it themselves
--                     'paper': an officer recorded a paper copy, with its file
--                     empty: recorded before this migration
--   recorded_by       who recorded the paper copy, and their name at the time
--   document_url      the paper copy's file: <chapter>/waivers/<name>
--
-- The database fills these in, whatever is sent. Who may record a waiver does
-- not change. Reading: the player, view_reports, edit_roster, and now
-- manage_waivers, so whoever records waivers can see them. A paper copy opens
-- for the same people and can't be swapped or removed once it is recorded.
-- Nobody records a paper copy of their own waiver. Changing anything else on a
-- waiver, such as when it ends, keeps how it was signed and who recorded it.
-- Additive, safe to run twice.
ALTER TABLE public.sports_waivers
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recorded_by_name text;
CREATE INDEX IF NOT EXISTS idx_sports_waivers_recorded_by ON public.sports_waivers(recorded_by);
CREATE INDEX IF NOT EXISTS idx_sports_waivers_document ON public.sports_waivers(document_url) WHERE document_url IS NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sports_waivers_source_check') THEN
    ALTER TABLE public.sports_waivers ADD CONSTRAINT sports_waivers_source_check CHECK (source IN ('member', 'paper'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.sports_waivers_who_signed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  -- The server, and an account being deleted.
  IF v_uid IS NULL THEN RETURN NEW; END IF;

  IF TG_OP = 'UPDATE' AND (NEW.org_id, NEW.member_id, NEW.waiver_type) IS DISTINCT FROM (OLD.org_id, OLD.member_id, OLD.waiver_type) THEN
    RAISE EXCEPTION 'A waiver can''t be moved to someone else.' USING ERRCODE = '42501';
  END IF;

  IF public.is_own_member_profile(NEW.member_id, NEW.org_id) THEN
    IF NEW.document_url LIKE '%/waivers/%' AND (TG_OP = 'INSERT' OR NEW.document_url IS DISTINCT FROM OLD.document_url) THEN
      RAISE EXCEPTION 'You can''t record a paper copy of your own waiver. Sign it yourself, or ask another officer to record it.' USING ERRCODE = '42501';
    END IF;
    -- Anything but signing leaves a completed waiver's record as it is.
    IF TG_OP = 'UPDATE' AND OLD.status = 'completed' AND NEW.status = 'completed' AND NEW.signed_at IS NOT DISTINCT FROM OLD.signed_at THEN
      NEW.source := OLD.source; NEW.recorded_by := OLD.recorded_by; NEW.recorded_by_name := OLD.recorded_by_name;
      NEW.document_url := OLD.document_url;
      RETURN NEW;
    END IF;
    NEW.source := NULL; NEW.recorded_by := NULL; NEW.recorded_by_name := NULL;
    IF NEW.status = 'completed' THEN
      NEW.source := 'member';
      NEW.signed_at := now();
    END IF;
    -- A player's own signature never carries a paper copy's file.
    IF NEW.document_url LIKE '%/waivers/%' THEN NEW.document_url := NULL; END IF;
    RETURN NEW;
  END IF;

  -- An officer. Taking a waiver back, or changing only when it ends.
  IF NEW.status IS DISTINCT FROM 'completed' THEN
    NEW.source := NULL; NEW.recorded_by := NULL; NEW.recorded_by_name := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'completed' AND NEW.signed_at IS NOT DISTINCT FROM OLD.signed_at AND NEW.document_url IS NOT DISTINCT FROM OLD.document_url THEN
    NEW.source := OLD.source; NEW.recorded_by := OLD.recorded_by; NEW.recorded_by_name := OLD.recorded_by_name;
    RETURN NEW;
  END IF;

  -- Recording a paper copy.
  IF TG_OP = 'UPDATE' AND OLD.status = 'completed' AND OLD.source = 'member' AND (OLD.expires_at IS NULL OR OLD.expires_at > now()) THEN
    RAISE EXCEPTION 'This player already signed this waiver themselves.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.member_profiles mp WHERE mp.id = NEW.member_id AND mp.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'This player isn''t on the team''s roster.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(NEW.document_url, '') NOT LIKE NEW.org_id::text || '/waivers/_%'
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'documents' AND o.name = NEW.document_url AND coalesce(o.owner::text, o.owner_id) = v_uid::text) THEN
    RAISE EXCEPTION 'Only the player can sign this waiver. To record a paper copy, add a photo or scan of it.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.sports_waivers w WHERE w.document_url = NEW.document_url AND w.id <> NEW.id) THEN
    RAISE EXCEPTION 'That file is already another waiver''s paper copy.' USING ERRCODE = '42501';
  END IF;
  NEW.source := 'paper';
  NEW.recorded_by := v_uid;
  NEW.recorded_by_name := coalesce((SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = v_uid), 'An officer');
  NEW.signed_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS sports_waivers_who_signed ON public.sports_waivers;
CREATE TRIGGER sports_waivers_who_signed BEFORE INSERT OR UPDATE ON public.sports_waivers
  FOR EACH ROW EXECUTE FUNCTION public.sports_waivers_who_signed();
REVOKE ALL ON FUNCTION public.sports_waivers_who_signed() FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS sports_waivers_select ON public.sports_waivers;
CREATE POLICY sports_waivers_select ON public.sports_waivers FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.my_orgs_with(ARRAY['view_reports', 'edit_roster', 'manage_waivers']::text[]))
    OR (public.is_org_member(org_id) AND public.is_own_member_profile(member_id, org_id)));
-- A member with a manage_waivers seat records them too, as the app already lets them.
DROP POLICY IF EXISTS sports_waivers_recorder_insert ON public.sports_waivers;
CREATE POLICY sports_waivers_recorder_insert ON public.sports_waivers FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.my_orgs_with(ARRAY['manage_waivers']::text[])));
DROP POLICY IF EXISTS sports_waivers_recorder_update ON public.sports_waivers;
CREATE POLICY sports_waivers_recorder_update ON public.sports_waivers FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.my_orgs_with(ARRAY['manage_waivers']::text[])))
  WITH CHECK (org_id IN (SELECT public.my_orgs_with(ARRAY['manage_waivers']::text[])));

-- ── The paper copy's file ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_recorded_waiver_file(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.sports_waivers w WHERE w.document_url = p_name AND w.source = 'paper');
$$;
CREATE OR REPLACE FUNCTION public.can_open_waiver_file(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.sports_waivers w WHERE w.document_url = p_name AND w.source = 'paper'
      AND (w.org_id IN (SELECT public.my_orgs_with(ARRAY['view_reports', 'edit_roster', 'manage_waivers']::text[]))
        OR (public.is_org_member(w.org_id) AND public.is_own_member_profile(w.member_id, w.org_id))));
$$;
REVOKE ALL ON FUNCTION public.is_recorded_waiver_file(text), public.can_open_waiver_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_recorded_waiver_file(text), public.can_open_waiver_file(text) TO authenticated, service_role;

DROP POLICY IF EXISTS waiver_files_select ON storage.objects;
CREATE POLICY waiver_files_select ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'documents' OR lower(split_part(name, '/', 2)) <> 'waivers'
    -- Whoever just uploaded it, until it is recorded. After that, only the people who read the waiver.
    OR (coalesce(owner::text, owner_id) = (SELECT auth.uid())::text AND created_at > now() - interval '1 hour' AND NOT public.is_recorded_waiver_file(name))
    OR public.can_open_waiver_file(name));
DROP POLICY IF EXISTS waiver_files_update ON storage.objects;
CREATE POLICY waiver_files_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'documents' OR lower(split_part(name, '/', 2)) <> 'waivers')
  WITH CHECK (bucket_id <> 'documents' OR lower(split_part(name, '/', 2)) <> 'waivers');
DROP POLICY IF EXISTS waiver_files_delete ON storage.objects;
CREATE POLICY waiver_files_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'documents' OR lower(split_part(name, '/', 2)) <> 'waivers' OR NOT public.is_recorded_waiver_file(name));
