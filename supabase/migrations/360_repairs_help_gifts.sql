-- 360: repairs, dues help and offline gifts are opened by permission. Every role
-- keeps the access it has today (#319).
--
--   handle_repairs     see and move repair requests: every officer role, as before.
--                      A seat uses manage_housing, such as House Manager.
--   review_dues_help   see and decide requests for help with dues: owner, president
--                      and treasurer, as before.
--   record_gifts       write down a cash or check gift: owner, president, vice
--                      president, treasurer and philanthropy chair, as before.
-- All three come from a role only. Safe to run twice.
INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('handle_repairs', 'Handle repair requests', true, false),
  ('review_dues_help', 'See and decide requests for help with dues', true, false),
  ('record_gifts', 'Record cash and check gifts', true, false)
ON CONFLICT (key) DO UPDATE
  SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;

INSERT INTO public.role_permissions (role, permission)
SELECT role, unnest(grants)
FROM (VALUES
  ('owner', ARRAY['handle_repairs', 'review_dues_help', 'record_gifts']::text[]),
  ('president', ARRAY['handle_repairs', 'review_dues_help', 'record_gifts']::text[]),
  ('vice_president', ARRAY['handle_repairs', 'record_gifts']::text[]),
  ('treasurer', ARRAY['handle_repairs', 'review_dues_help', 'record_gifts']::text[]),
  ('secretary', ARRAY['handle_repairs']::text[]),
  ('social_chair', ARRAY['handle_repairs']::text[]),
  ('recruitment_chair', ARRAY['handle_repairs']::text[]),
  ('risk_manager', ARRAY['handle_repairs']::text[]),
  ('philanthropy_chair', ARRAY['handle_repairs', 'record_gifts']::text[]),
  ('alumni_chair', ARRAY['handle_repairs']::text[]),
  ('nme_chair', ARRAY['handle_repairs']::text[]),
  ('standards_chair', ARRAY['handle_repairs']::text[]),
  ('pr_chair', ARRAY['handle_repairs']::text[]),
  ('advisor', ARRAY['handle_repairs']::text[]),
  ('captain', ARRAY['handle_repairs']::text[]),
  ('co_captain', ARRAY['handle_repairs']::text[]),
  ('coach', ARRAY['handle_repairs']::text[]),
  ('travel_coordinator', ARRAY['handle_repairs']::text[]),
  ('equipment_manager', ARRAY['handle_repairs']::text[]),
  ('safety_officer', ARRAY['handle_repairs']::text[])
) AS mapping(role, grants)
ON CONFLICT DO NOTHING;

-- ── Repairs ──────────────────────────────────────────────────
-- Filing a request and removing one stay as they are (migration 087).
DROP POLICY IF EXISTS maintenance_requests_select ON public.maintenance_requests;
CREATE POLICY maintenance_requests_select ON public.maintenance_requests FOR SELECT TO authenticated
  USING (
    org_id IN (SELECT public.my_orgs_with(ARRAY['handle_repairs', 'manage_housing']::text[]))
    OR (public.is_org_member(org_id) AND submitted_by = (SELECT auth.uid()))
  );
DROP POLICY IF EXISTS maintenance_requests_update ON public.maintenance_requests;
CREATE POLICY maintenance_requests_update ON public.maintenance_requests FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.my_orgs_with(ARRAY['handle_repairs', 'manage_housing']::text[])))
  WITH CHECK (org_id IN (SELECT public.my_orgs_with(ARRAY['handle_repairs', 'manage_housing']::text[])));

-- The photo follows its request (migration 287).
CREATE OR REPLACE FUNCTION public.can_open_repair_photo(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.maintenance_photos p
    JOIN public.maintenance_requests r ON r.id = p.request_id
    WHERE p.path = p_path
      AND (r.org_id IN (SELECT public.my_orgs_with(ARRAY['handle_repairs', 'manage_housing']::text[]))
        OR (r.submitted_by = (SELECT auth.uid()) AND public.is_org_member(r.org_id)))
  );
$$;
REVOKE ALL ON FUNCTION public.can_open_repair_photo(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_open_repair_photo(text) TO authenticated, service_role;

DROP POLICY IF EXISTS repair_photos_delete ON storage.objects;
CREATE POLICY repair_photos_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
  USING (bucket_id <> 'photos' OR lower(split_part(name, '/', 2)) <> 'maintenance'
    OR (coalesce(owner::text, owner_id) = (SELECT auth.uid())::text AND NOT public.is_attached_repair_photo(name))
    OR public.storage_object_org_id(name) IN (SELECT public.my_orgs_with(ARRAY['handle_repairs', 'manage_housing']::text[])));

-- ── Help with dues ───────────────────────────────────────────
-- Asking stays as it is (migration 075).
DROP POLICY IF EXISTS hardship_select ON public.hardship_requests;
CREATE POLICY hardship_select ON public.hardship_requests FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR org_id IN (SELECT public.my_orgs_with(ARRAY['review_dues_help']::text[])));
DROP POLICY IF EXISTS hardship_treasurer_update ON public.hardship_requests;
CREATE POLICY hardship_treasurer_update ON public.hardship_requests FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.my_orgs_with(ARRAY['review_dues_help']::text[])))
  WITH CHECK (org_id IN (SELECT public.my_orgs_with(ARRAY['review_dues_help']::text[])));
