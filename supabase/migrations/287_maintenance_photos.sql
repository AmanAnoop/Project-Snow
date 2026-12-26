-- Repair photos (#263): a photo a member uploads with a repair request lives
-- in the private photos bucket; this table holds its path, one per request.
-- It only adds to maintenance_requests, whose rules and photo link column
-- stay as they are (a pasted https link still goes there).
--
-- Who sees a photo's path: whoever can see the request (the database's rule
-- on maintenance_requests: officers, or the member who filed it).
-- Who adds one: only the member who filed the request, once, with a photo they
-- uploaded themselves to their chapter's maintenance folder. Nobody changes or
-- removes it here.
-- The stored photo follows the same rule: until it is attached only the person
-- who uploaded it opens it, and after that whoever can see the request.

CREATE TABLE IF NOT EXISTS public.maintenance_photos (
  request_id uuid PRIMARY KEY REFERENCES public.maintenance_requests(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT maintenance_photos_path_check CHECK (
    path ~ '^[0-9a-f-]{36}/maintenance/[0-9a-f-]{36}\.(jpg|png|webp)$'
    AND split_part(path, '/', 1) = org_id::text
  )
);

CREATE INDEX IF NOT EXISTS idx_maintenance_photos_org ON public.maintenance_photos(org_id);

-- One photo belongs to one request.
CREATE UNIQUE INDEX IF NOT EXISTS uq_maintenance_photos_path ON public.maintenance_photos(path);

-- Whether the signed-in person uploaded this photo.
CREATE OR REPLACE FUNCTION public.uploaded_repair_photo(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM storage.objects o
    WHERE o.bucket_id = 'photos' AND o.name = p_path
      AND coalesce(o.owner::text, o.owner_id) = (SELECT auth.uid())::text
  );
$$;

-- Whether the signed-in person can see the request this photo is attached to:
-- the member who filed it, or an active officer (the people who handle repairs).
CREATE OR REPLACE FUNCTION public.can_open_repair_photo(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.maintenance_photos p
    JOIN public.maintenance_requests r ON r.id = p.request_id
    WHERE p.path = p_path
      AND (public.is_org_officer(r.org_id)
        OR (r.submitted_by = (SELECT auth.uid()) AND public.is_org_member(r.org_id)))
  );
$$;
CREATE OR REPLACE FUNCTION public.is_attached_repair_photo(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.maintenance_photos p WHERE p.path = p_path);
$$;
REVOKE ALL ON FUNCTION public.uploaded_repair_photo(text), public.can_open_repair_photo(text), public.is_attached_repair_photo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.uploaded_repair_photo(text), public.can_open_repair_photo(text), public.is_attached_repair_photo(text) TO authenticated, service_role;

ALTER TABLE public.maintenance_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS maintenance_photos_select ON public.maintenance_photos;
CREATE POLICY maintenance_photos_select ON public.maintenance_photos FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.maintenance_requests r
    WHERE r.id = maintenance_photos.request_id AND r.org_id = maintenance_photos.org_id
  ));

DROP POLICY IF EXISTS maintenance_photos_insert ON public.maintenance_photos;
CREATE POLICY maintenance_photos_insert ON public.maintenance_photos FOR INSERT TO authenticated
  WITH CHECK (
    public.is_org_member(org_id)
    AND EXISTS (
      SELECT 1 FROM public.maintenance_requests r
      WHERE r.id = maintenance_photos.request_id
        AND r.org_id = maintenance_photos.org_id
        AND r.submitted_by = (SELECT auth.uid())
    )
    AND public.uploaded_repair_photo(path)
  );

REVOKE ALL ON public.maintenance_photos FROM anon;
GRANT SELECT, INSERT ON public.maintenance_photos TO authenticated;

-- ── The stored photo ─────────────────────────────────────────
-- Restrictive, so these hold on top of the chapter-wide rules for the photos
-- bucket (migration 063). Every other folder is untouched.
DROP POLICY IF EXISTS repair_photos_select ON storage.objects;
CREATE POLICY repair_photos_select ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'photos' OR lower(split_part(name, '/', 2)) <> 'maintenance'
    OR coalesce(owner::text, owner_id) = (SELECT auth.uid())::text
    OR public.can_open_repair_photo(name));

-- A photo is never swapped for another one.
DROP POLICY IF EXISTS repair_photos_update ON storage.objects;
CREATE POLICY repair_photos_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (bucket_id <> 'photos' OR lower(split_part(name, '/', 2)) <> 'maintenance')
  WITH CHECK (bucket_id <> 'photos' OR lower(split_part(name, '/', 2)) <> 'maintenance');

-- Someone can take back a photo they haven't sent. After that, only the people
-- who handle repairs can remove it.
DROP POLICY IF EXISTS repair_photos_delete ON storage.objects;
CREATE POLICY repair_photos_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'photos' OR lower(split_part(name, '/', 2)) <> 'maintenance'
    OR (coalesce(owner::text, owner_id) = (SELECT auth.uid())::text AND NOT public.is_attached_repair_photo(name))
    OR public.is_org_officer(public.storage_object_org_id(name)));
