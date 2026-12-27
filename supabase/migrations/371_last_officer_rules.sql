-- 371: the last tables that asked "is this any officer?" ask for a permission.
-- Every role keeps the access it has today, and nobody gains any (#312, decision on #201).
--
--   keep_chapter_records   what officer roles can already do with alumni, big and
--                          little matches, new member lessons, club elections,
--                          applications and goals, rooms and house contacts,
--                          interchapter proposals, reimbursements (reading), waivers
--                          and study hour goals
-- It comes from a role only. Seats keep the rules they already have on these tables.
--
-- Each rule stays as it is, word for word, except that is_org_officer(chapter)
-- becomes this permission, as in 307, 311 and 312. Safe to run twice.
--
-- Kept on is_org_officer on purpose:
--   * repair_photos_delete (287), for removing a repair photo that was sent;
--   * the functions that let an officer past a step for members: checking people
--     in at an event, RSVP limits, trip confirmations, study hours, a member's
--     private details, and files in storage. They hold no list of their own, and
--     is_org_officer answers the same as this permission for every role.
INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('keep_chapter_records', 'Keep alumni, new member, club, housing, waiver and reimbursement records', true, false)
ON CONFLICT (key) DO UPDATE
  SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;

INSERT INTO public.role_permissions (role, permission)
SELECT role, unnest(grants)
FROM (VALUES
  ('owner', ARRAY['keep_chapter_records']::text[]),
  ('president', ARRAY['keep_chapter_records']::text[]),
  ('vice_president', ARRAY['keep_chapter_records']::text[]),
  ('treasurer', ARRAY['keep_chapter_records']::text[]),
  ('secretary', ARRAY['keep_chapter_records']::text[]),
  ('social_chair', ARRAY['keep_chapter_records']::text[]),
  ('recruitment_chair', ARRAY['keep_chapter_records']::text[]),
  ('risk_manager', ARRAY['keep_chapter_records']::text[]),
  ('philanthropy_chair', ARRAY['keep_chapter_records']::text[]),
  ('alumni_chair', ARRAY['keep_chapter_records']::text[]),
  ('nme_chair', ARRAY['keep_chapter_records']::text[]),
  ('standards_chair', ARRAY['keep_chapter_records']::text[]),
  ('pr_chair', ARRAY['keep_chapter_records']::text[]),
  ('advisor', ARRAY['keep_chapter_records']::text[]),
  ('captain', ARRAY['keep_chapter_records']::text[]),
  ('co_captain', ARRAY['keep_chapter_records']::text[]),
  ('coach', ARRAY['keep_chapter_records']::text[]),
  ('travel_coordinator', ARRAY['keep_chapter_records']::text[]),
  ('equipment_manager', ARRAY['keep_chapter_records']::text[]),
  ('safety_officer', ARRAY['keep_chapter_records']::text[])
) AS mapping(role, grants)
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  pol record;
  -- is_org_officer(...), with or without its schema; the chapter may itself be a call.
  v_old text := '(?:public\.)?is_org_officer\(((?:[^()]|\([^()]*\))*)\)';
  v_new text := '(\1 IN (SELECT public.my_orgs_with(ARRAY[''keep_chapter_records'']::text[])))';
BEGIN
  FOR pol IN
    SELECT p.tablename, p.policyname, p.qual, p.with_check FROM pg_policies p
    WHERE p.schemaname = 'public' AND coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ~ v_old
      AND p.tablename IN ('alumni_campaigns', 'alumni_profiles', 'big_little_matches', 'club_election_candidates', 'club_elections', 'club_membership_applications',
        'club_service_goals', 'housing_assignments', 'housing_contacts', 'housing_rooms', 'interchapter_ideas', 'interchapter_proposals', 'nme_modules', 'nme_progress', 'reimbursements',
        'sports_waivers', 'study_hours_goal_overrides')
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I', pol.policyname, pol.tablename)
      || coalesce(' USING (' || regexp_replace(pol.qual, v_old, v_new, 'g') || ')', '')
      || coalesce(' WITH CHECK (' || regexp_replace(pol.with_check, v_old, v_new, 'g') || ')', '');
  END LOOP;
END;
$$;
