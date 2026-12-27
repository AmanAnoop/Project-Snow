-- 312: documents, photos, form answers, the roster and the audit log are opened
-- by permission, and every role keeps the access it has today (decision on #201
-- and #312, 2026-12-26).
--
--   keep_member_records    private documents and folders, photos waiting for
--                          approval, albums, comments, form answers, roster entries
--                          and the audit log
-- It writes down what officer roles can already do, and comes from a role only.
-- A seat uses the permission named for each table below.
-- Roster entries and the audit log have none: they stay with the roles, because
-- a roster entry can carry the role someone gets when they join.
--
-- Each rule stays as it is, word for word, except that is_org_officer(chapter)
-- becomes these permissions, as in 307. Members keep what they can do.
-- Safe to run twice.
INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('keep_member_records', 'Open private documents, photos, form answers and the roster', true, false)
ON CONFLICT (key) DO UPDATE
  SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;

INSERT INTO public.role_permissions (role, permission)
SELECT role, unnest(grants)
FROM (VALUES
  ('owner', ARRAY['keep_member_records']::text[]),
  ('president', ARRAY['keep_member_records']::text[]),
  ('vice_president', ARRAY['keep_member_records']::text[]),
  ('treasurer', ARRAY['keep_member_records']::text[]),
  ('secretary', ARRAY['keep_member_records']::text[]),
  ('social_chair', ARRAY['keep_member_records']::text[]),
  ('recruitment_chair', ARRAY['keep_member_records']::text[]),
  ('risk_manager', ARRAY['keep_member_records']::text[]),
  ('philanthropy_chair', ARRAY['keep_member_records']::text[]),
  ('alumni_chair', ARRAY['keep_member_records']::text[]),
  ('nme_chair', ARRAY['keep_member_records']::text[]),
  ('standards_chair', ARRAY['keep_member_records']::text[]),
  ('pr_chair', ARRAY['keep_member_records']::text[]),
  ('advisor', ARRAY['keep_member_records']::text[]),
  ('captain', ARRAY['keep_member_records']::text[]),
  ('co_captain', ARRAY['keep_member_records']::text[]),
  ('coach', ARRAY['keep_member_records']::text[]),
  ('travel_coordinator', ARRAY['keep_member_records']::text[]),
  ('equipment_manager', ARRAY['keep_member_records']::text[]),
  ('safety_officer', ARRAY['keep_member_records']::text[])
) AS mapping(role, grants)
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  pol record;
  -- is_org_officer(...), with or without its schema.
  v_old text := '(?:public\.)?is_org_officer\(((?:[^()]|\([^()]*\))*)\)';
  v_new text;
BEGIN
  FOR pol IN
    SELECT p.tablename, p.policyname, p.qual, p.with_check, t.seat
    FROM pg_policies p JOIN (VALUES
      ('documents', 'manage_documents'),
      ('document_folders', 'manage_documents'),
      ('photos', 'approve_photos'),
      ('photo_albums', 'approve_photos'),
      ('photo_comments', 'approve_photos'),
      ('form_responses', 'manage_forms'),
      ('member_profiles', NULL::text),
      ('audit_logs', NULL::text)
    ) AS t(tablename, seat) ON t.tablename = p.tablename
    WHERE p.schemaname = 'public' AND coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ~ v_old
  LOOP
    v_new := format('(public.has_permission(\1, %L)', 'keep_member_records') || coalesce(format(' OR public.has_permission(\1, %L)', pol.seat), '') || ')';
    EXECUTE format('ALTER POLICY %I ON public.%I', pol.policyname, pol.tablename)
      || coalesce(' USING (' || regexp_replace(pol.qual, v_old, v_new, 'g') || ')', '')
      || coalesce(' WITH CHECK (' || regexp_replace(pol.with_check, v_old, v_new, 'g') || ')', '');
  END LOOP;
END;
$$;
