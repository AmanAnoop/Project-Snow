-- 334: a person can ask not to be posted, and a photo they are in is never approved.
--
--   photo_people    who is in a photo
--   photo_choices   who asked not to be posted
--
-- A photo with such a person in it always has the status do_not_post, which
-- every screen that shows approved photos already leaves out. The database
-- keeps it so: when someone is added to a photo, when someone asks, and when
-- anyone tries to approve it. A flagged or removed photo keeps that mark and is
-- held all the same (held_for_person). If they change their mind the photo
-- stays as it is until an officer approves it again.
--
-- Its stored file opens only for the person who uploaded it and the people who
-- review photos (approve_photos, manage_events). Safe to run twice.
CREATE TABLE IF NOT EXISTS public.photo_people (
  photo_id uuid NOT NULL REFERENCES public.photos(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  added_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (photo_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_photo_people_member ON public.photo_people(member_id);
CREATE INDEX IF NOT EXISTS idx_photo_people_added_by ON public.photo_people(added_by);
CREATE TABLE IF NOT EXISTS public.photo_choices (
  member_id uuid PRIMARY KEY REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  do_not_post boolean NOT NULL,
  -- True when the person chose it themselves: then only they can take it back.
  chosen_by_member boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_photo_choices_org ON public.photo_choices(org_id) WHERE do_not_post;
CREATE INDEX IF NOT EXISTS idx_photos_storage_path ON public.photos(storage_path);
-- True while someone in the photo has asked, whatever else an officer has marked it. The database fills it in.
ALTER TABLE public.photos ADD COLUMN IF NOT EXISTS held_for_person boolean NOT NULL DEFAULT false;

ALTER TABLE public.photo_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.photo_choices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.photo_people, public.photo_choices FROM anon, authenticated;
GRANT SELECT ON public.photo_people, public.photo_choices TO authenticated;
GRANT ALL ON public.photo_people, public.photo_choices TO service_role;
-- Whoever can see the photo.
DROP POLICY IF EXISTS photo_people_select ON public.photo_people;
CREATE POLICY photo_people_select ON public.photo_people FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.photos p WHERE p.id = photo_id));
-- The person, and the people who review photos.
DROP POLICY IF EXISTS photo_choices_select ON public.photo_choices;
CREATE POLICY photo_choices_select ON public.photo_choices FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.my_orgs_with(ARRAY['approve_photos', 'manage_events']::text[]))
    OR public.is_own_member_profile(member_id, org_id));

-- ── The photo's status follows ───────────────────────────────
CREATE OR REPLACE FUNCTION public.photo_has_person_not_to_post(p_photo_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.photo_people pp JOIN public.photo_choices c ON c.member_id = pp.member_id AND c.do_not_post WHERE pp.photo_id = p_photo_id);
$$;
CREATE OR REPLACE FUNCTION public.photos_keep_held_back()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  NEW.held_for_person := public.photo_has_person_not_to_post(NEW.id);
  IF NEW.status IN ('pending', 'approved', 'chapter_only') THEN
    IF NEW.held_for_person THEN
      IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Someone in this photo asked not to be posted, so it can''t be approved.' USING ERRCODE = 'P0001';
      END IF;
      NEW.status := 'do_not_post';
    ELSIF coalesce(NEW.do_not_post, false) THEN
      NEW.status := 'do_not_post';
    END IF;
  END IF;
  IF NEW.status = 'do_not_post' THEN NEW.is_instagram_ready := false; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS photos_keep_held_back ON public.photos;
CREATE TRIGGER photos_keep_held_back BEFORE INSERT OR UPDATE ON public.photos
  FOR EACH ROW EXECUTE FUNCTION public.photos_keep_held_back();

-- Touching a photo lets the rule above decide it again, whatever its status.
CREATE OR REPLACE FUNCTION public.photo_people_recheck()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'photo_people' THEN
    UPDATE public.photos SET held_for_person = held_for_person WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.photo_id ELSE NEW.photo_id END;
  ELSE
    UPDATE public.photos SET held_for_person = held_for_person
    WHERE id IN (SELECT pp.photo_id FROM public.photo_people pp WHERE pp.member_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.member_id ELSE NEW.member_id END);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS photo_people_recheck ON public.photo_people;
CREATE TRIGGER photo_people_recheck AFTER INSERT OR DELETE ON public.photo_people FOR EACH ROW EXECUTE FUNCTION public.photo_people_recheck();
DROP TRIGGER IF EXISTS photo_choices_recheck ON public.photo_choices;
CREATE TRIGGER photo_choices_recheck AFTER INSERT OR UPDATE OR DELETE ON public.photo_choices FOR EACH ROW EXECUTE FUNCTION public.photo_people_recheck();
REVOKE ALL ON FUNCTION public.photo_has_person_not_to_post(uuid), public.photos_keep_held_back(), public.photo_people_recheck() FROM PUBLIC, anon, authenticated;

-- Photos an officer already marked, and nothing else.
UPDATE public.photos SET status = 'do_not_post' WHERE do_not_post AND status IN ('pending', 'approved', 'chapter_only');

-- ── Saving who is in a photo, and a person's choice ──────────
-- Adding: the person, whoever uploaded the photo, and the people who review
-- photos. Taking away: the person and the reviewers; the uploader too, unless
-- the person asked not to be posted. Answers with the photo's status.
CREATE OR REPLACE FUNCTION public.set_photo_person(p_photo_id uuid, p_member_id uuid, p_in_photo boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_photo public.photos%ROWTYPE;
  v_reviewer boolean; v_own boolean; v_asked boolean;
BEGIN
  SELECT * INTO v_photo FROM public.photos WHERE id = p_photo_id;
  IF v_uid IS NULL OR v_photo.id IS NULL OR NOT public.is_org_member(v_photo.org_id) THEN
    RAISE EXCEPTION 'We couldn''t find that photo.' USING ERRCODE = '42501';
  END IF;
  v_reviewer := v_photo.org_id IN (SELECT public.my_orgs_with(ARRAY['approve_photos', 'manage_events']::text[]));
  v_own := v_photo.uploaded_by = v_uid;
  IF NOT v_reviewer AND v_own IS NOT TRUE
     AND NOT (public.is_own_member_profile(p_member_id, v_photo.org_id) AND (v_photo.status = 'approved' OR EXISTS (
       SELECT 1 FROM public.photo_people pp WHERE pp.photo_id = p_photo_id AND pp.member_id = p_member_id))) THEN
    RAISE EXCEPTION 'You can only say that you are in this photo yourself.' USING ERRCODE = '42501';
  END IF;
  -- Takes turns with the person's own choice, so neither misses the other.
  PERFORM 1 FROM public.member_profiles WHERE id = p_member_id AND org_id = v_photo.org_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That person isn''t in this chapter.' USING ERRCODE = '42501';
  END IF;
  IF p_in_photo THEN
    INSERT INTO public.photo_people (photo_id, member_id, added_by) VALUES (p_photo_id, p_member_id, v_uid) ON CONFLICT DO NOTHING;
  ELSE
    v_asked := EXISTS (SELECT 1 FROM public.photo_choices c WHERE c.member_id = p_member_id AND c.do_not_post);
    IF v_asked AND NOT v_reviewer AND NOT public.is_own_member_profile(p_member_id, v_photo.org_id) THEN
      RAISE EXCEPTION 'Ask an officer who reviews photos to change this.' USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.photo_people WHERE photo_id = p_photo_id AND member_id = p_member_id;
  END IF;
  RETURN (SELECT status::text FROM public.photos WHERE id = p_photo_id);
END;
$$;

-- The person, or someone who reviews photos on their behalf. What a person
-- chose themselves, only they can take back. Answers with how many photos
-- they are in that are held back.
CREATE OR REPLACE FUNCTION public.set_photo_choice(p_org_id uuid, p_member_id uuid, p_do_not_post boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_self boolean := (SELECT auth.uid()) IS NOT NULL AND public.is_org_member(p_org_id) AND public.is_own_member_profile(p_member_id, p_org_id);
BEGIN
  IF NOT v_self AND (SELECT auth.uid() IS NULL OR p_org_id NOT IN (SELECT public.my_orgs_with(ARRAY['approve_photos', 'manage_events']::text[]))) THEN
    RAISE EXCEPTION 'You can only choose this for yourself.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.member_profiles WHERE id = p_member_id AND org_id = p_org_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That person isn''t in this chapter.' USING ERRCODE = '42501';
  END IF;
  IF NOT v_self AND EXISTS (SELECT 1 FROM public.photo_choices c WHERE c.member_id = p_member_id AND c.chosen_by_member AND c.do_not_post) THEN
    IF p_do_not_post THEN RETURN (SELECT count(*) FROM public.photo_people WHERE member_id = p_member_id); END IF;
    RAISE EXCEPTION 'This person chose this themselves, so only they can change it.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.photo_choices AS c (member_id, org_id, do_not_post, chosen_by_member) VALUES (p_member_id, p_org_id, p_do_not_post, v_self)
  ON CONFLICT (member_id) DO UPDATE SET do_not_post = excluded.do_not_post, chosen_by_member = excluded.chosen_by_member, updated_at = now();
  RETURN CASE WHEN p_do_not_post THEN (SELECT count(*) FROM public.photo_people WHERE member_id = p_member_id) ELSE 0 END;
END;
$$;
REVOKE ALL ON FUNCTION public.set_photo_person(uuid, uuid, boolean), public.set_photo_choice(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_photo_person(uuid, uuid, boolean), public.set_photo_choice(uuid, uuid, boolean) TO authenticated, service_role;

-- ── The stored file ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.can_open_photo_file(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.photos p
    WHERE p.storage_path = p_name AND (p.held_for_person OR coalesce(p.do_not_post, false) OR p.status = 'do_not_post')
      AND p.uploaded_by IS DISTINCT FROM (SELECT auth.uid())
      AND p.org_id NOT IN (SELECT public.my_orgs_with(ARRAY['approve_photos', 'manage_events']::text[])));
$$;
REVOKE ALL ON FUNCTION public.can_open_photo_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_open_photo_file(text) TO authenticated, service_role;
DROP POLICY IF EXISTS photo_files_select ON storage.objects;
CREATE POLICY photo_files_select ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'photos' OR public.can_open_photo_file(name));
