-- Repair photos (#263): a photo a member uploads with a repair request lives
-- in the private photos bucket; this table holds its path, one per request.
-- It only adds to maintenance_requests, whose rules and photo link column
-- stay as they are (a pasted https link still goes there).
--
-- Who sees a photo's path: whoever can see the request (the database's rule
-- on maintenance_requests: officers, or the member who filed it).
-- Who adds one: only the member who filed the request, once, inside their
-- chapter's maintenance folder. Nobody changes or removes it here.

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
  );

REVOKE ALL ON public.maintenance_photos FROM anon;
GRANT SELECT, INSERT ON public.maintenance_photos TO authenticated;
