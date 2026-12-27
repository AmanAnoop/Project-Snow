-- 307: chapter lists and event records are opened by permission, and every role
-- keeps the access it has today (decision on #201 and #312, 2026-12-26).
--
-- Two permissions write down what officer roles can already do:
--   keep_chapter_lists   vendors, saved places, text templates, social posts
--                        and their reviews, yearbook sections, photo requests
--   keep_event_records   events and drafts, RSVPs, comments, debriefs, risk
--                        checklists
-- They come from a role only. A seat uses the permission it already has, named
-- for each table below.
--
-- Each rule stays as it is, word for word, except that is_org_officer(chapter)
-- becomes "chapter is one of my_orgs_with(these permissions)". Members keep what
-- they can do. Safe to run twice.

-- The chapters where the signed-in person holds any of these permissions, by
-- role or seat. The same answer as has_permission(chapter, ...), but a rule can
-- ask it once for the whole query instead of once for every row.
CREATE OR REPLACE FUNCTION public.my_orgs_with(p_permissions text[])
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT om.org_id FROM public.org_members om
  WHERE om.user_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.effective_permissions(om.org_id) AS permission WHERE permission = ANY (p_permissions));
$$;
REVOKE ALL ON FUNCTION public.my_orgs_with(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.my_orgs_with(text[]) TO anon, authenticated, service_role;
COMMENT ON FUNCTION public.my_orgs_with(text[]) IS
  'Signed-out visitors: called by access rules that also run for them, and always empty for them.';

INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('keep_chapter_lists', 'Keep vendors, places, templates and social posts', true, false),
  ('keep_event_records', 'Keep event, RSVP and risk records', true, false)
ON CONFLICT (key) DO UPDATE
  SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;

INSERT INTO public.role_permissions (role, permission)
SELECT role, unnest(grants)
FROM (VALUES
  ('owner', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('president', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('vice_president', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('treasurer', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('secretary', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('social_chair', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('recruitment_chair', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('risk_manager', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('philanthropy_chair', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('alumni_chair', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('nme_chair', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('standards_chair', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('pr_chair', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('advisor', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('captain', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('co_captain', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('coach', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('travel_coordinator', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('equipment_manager', ARRAY['keep_chapter_lists', 'keep_event_records']::text[]),
  ('safety_officer', ARRAY['keep_chapter_lists', 'keep_event_records']::text[])
) AS mapping(role, grants)
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  pol record;
  -- is_org_officer(...), with or without its schema; the chapter may itself be a call, such as event_org_id(event_id).
  v_old text := '(?:public\.)?is_org_officer\(((?:[^()]|\([^()]*\))*)\)';
  v_new text;
BEGIN
  FOR pol IN
    SELECT p.tablename, p.policyname, p.qual, p.with_check, t.keep, t.seat
    FROM pg_policies p JOIN (VALUES
      ('vendors', 'keep_chapter_lists', 'manage_vendors'),
      ('org_location_presets', 'keep_chapter_lists', 'manage_events'),
      ('sms_templates', 'keep_chapter_lists', 'send_mass_texts'),
      ('collab_posts', 'keep_chapter_lists', 'manage_social'),
      ('pr_compliance_reviews', 'keep_chapter_lists', 'manage_social'),
      ('yearbook_sections', 'keep_chapter_lists', 'approve_photos'),
      ('photo_requests', 'keep_chapter_lists', 'approve_photos'),
      ('event_photo_prompt_batches', 'keep_chapter_lists', 'approve_photos'),
      ('events', 'keep_event_records', 'manage_events'),
      ('event_rsvps', 'keep_event_records', 'manage_events'),
      ('event_comments', 'keep_event_records', 'manage_events'),
      ('event_debriefs', 'keep_event_records', 'manage_events'),
      ('risk_checklists', 'keep_event_records', 'manage_events'),
      ('risk_checklist_items', 'keep_event_records', 'manage_events')
    ) AS t(tablename, keep, seat) ON t.tablename = p.tablename
    WHERE p.schemaname = 'public' AND coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ~ v_old
  LOOP
    v_new := format('(\1 IN (SELECT public.my_orgs_with(ARRAY[%L, %L]::text[])))', pol.keep, pol.seat);
    EXECUTE format('ALTER POLICY %I ON public.%I', pol.policyname, pol.tablename)
      || coalesce(' USING (' || regexp_replace(pol.qual, v_old, v_new, 'g') || ')', '')
      || coalesce(' WITH CHECK (' || regexp_replace(pol.with_check, v_old, v_new, 'g') || ')', '');
  END LOOP;
END;
$$;
