-- Permission catalog and the current role map. Finance privileges are role-only.
CREATE TABLE IF NOT EXISTS public.permissions (
  key text PRIMARY KEY,
  label text NOT NULL,
  sensitive boolean NOT NULL DEFAULT false,
  delegable boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS public.role_permissions (
  role text NOT NULL,
  permission text NOT NULL REFERENCES public.permissions(key),
  PRIMARY KEY (role, permission)
);
CREATE TABLE IF NOT EXISTS public.position_permissions (
  position_id uuid NOT NULL REFERENCES public.org_positions(id) ON DELETE CASCADE,
  permission text NOT NULL REFERENCES public.permissions(key),
  PRIMARY KEY (position_id, permission)
);

ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.position_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.permissions, public.role_permissions, public.position_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.permissions, public.role_permissions, public.position_permissions TO authenticated;
DROP POLICY IF EXISTS permissions_read ON public.permissions;
CREATE POLICY permissions_read ON public.permissions FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS role_permissions_read ON public.role_permissions;
CREATE POLICY role_permissions_read ON public.role_permissions FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS position_permissions_read ON public.position_permissions;
CREATE POLICY position_permissions_read ON public.position_permissions FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.org_positions p WHERE p.id = position_id
      AND public.is_org_member(p.org_id)
  )
);

INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('view_roster', 'View the roster', false, true),
  ('edit_roster', 'Edit the roster', true, true),
  ('view_payments', 'View chapter payments', true, false),
  ('manage_payments', 'Manage chapter payments', true, false),
  ('view_recruitment', 'View recruitment records', true, true),
  ('manage_recruitment', 'Manage recruitment', true, true),
  ('send_mass_texts', 'Send group texts', true, true),
  ('manage_events', 'Manage events', false, true),
  ('manage_guest_lists', 'Manage guest lists', false, true),
  ('view_incidents', 'View incident reports', true, true),
  ('manage_incidents', 'Manage incident reports', true, true),
  ('view_photos', 'View photos', false, true),
  ('approve_photos', 'Approve photos', false, true),
  ('view_standards', 'View standards cases', true, true),
  ('manage_standards', 'Manage standards cases', true, true),
  ('view_documents', 'View documents', false, true),
  ('manage_documents', 'Manage documents', true, true),
  ('view_reports', 'View reports', true, true),
  ('manage_org_settings', 'Edit chapter settings', true, true),
  ('manage_budget', 'Manage the budget', true, false),
  ('manage_housing', 'Manage rooms and housing', false, true),
  ('manage_nme', 'Manage new member education', false, true),
  ('view_injuries', 'View injury reports', true, true),
  ('manage_injuries', 'Manage injury reports', true, true),
  ('manage_waivers', 'Manage waivers', true, true),
  ('manage_tryouts', 'Manage tryouts', true, true),
  ('manage_travel', 'Manage travel', false, true),
  ('manage_equipment', 'Manage equipment', false, true),
  ('manage_vendors', 'Manage vendors', false, true),
  ('manage_alumni', 'Manage alumni activities', false, true),
  ('admin', 'Use organization administration', true, false),
  ('manage_philanthropy', 'Manage philanthropy campaigns', false, true),
  ('manage_social', 'Manage the social calendar', false, true),
  ('manage_governance', 'Manage meetings and votes', true, true),
  ('manage_study_hours', 'Manage study hours', true, true),
  ('manage_points', 'Manage points', true, true),
  ('manage_forms', 'Manage forms', true, true),
  ('manage_tasks', 'Manage chapter tasks', false, true),
  ('manage_club', 'Manage club settings', true, true),
  ('send_announcements', 'Send announcements', true, true),
  ('scan_tickets', 'Scan event tickets', false, true),
  ('manage_interchapter', 'Manage interchapter activities', false, true),
  ('view_team_dues', 'View team dues', true, false)
ON CONFLICT (key) DO UPDATE
  SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;

INSERT INTO public.role_permissions (role, permission)
SELECT role, unnest(grants)
FROM (VALUES
  ('owner', ARRAY['view_roster', 'edit_roster', 'view_payments', 'manage_payments', 'view_recruitment', 'manage_recruitment', 'send_mass_texts', 'manage_events', 'manage_guest_lists', 'view_incidents', 'manage_incidents', 'view_photos', 'approve_photos', 'view_standards', 'manage_standards', 'view_documents', 'manage_documents', 'view_reports', 'manage_org_settings', 'manage_budget', 'manage_housing', 'manage_nme', 'view_injuries', 'manage_injuries', 'manage_waivers', 'manage_tryouts', 'manage_travel', 'manage_equipment', 'manage_vendors', 'manage_alumni', 'admin', 'manage_philanthropy', 'manage_social', 'manage_governance', 'manage_study_hours', 'manage_points', 'manage_forms', 'manage_tasks', 'manage_club', 'send_announcements', 'scan_tickets', 'manage_interchapter', 'view_team_dues']::text[]),
  ('president', ARRAY['view_roster', 'edit_roster', 'view_payments', 'manage_payments', 'view_recruitment', 'manage_recruitment', 'send_mass_texts', 'manage_events', 'manage_guest_lists', 'view_incidents', 'manage_incidents', 'view_photos', 'approve_photos', 'view_standards', 'manage_standards', 'view_documents', 'manage_documents', 'view_reports', 'manage_org_settings', 'manage_budget', 'manage_housing', 'manage_nme', 'view_injuries', 'manage_injuries', 'manage_waivers', 'manage_tryouts', 'manage_travel', 'manage_equipment', 'manage_vendors', 'manage_alumni', 'admin', 'manage_philanthropy', 'manage_social', 'manage_governance', 'manage_study_hours', 'manage_points', 'manage_forms', 'manage_tasks', 'manage_club', 'send_announcements', 'scan_tickets', 'manage_interchapter', 'view_team_dues']::text[]),
  ('vice_president', ARRAY['view_roster', 'edit_roster', 'view_payments', 'manage_payments', 'manage_events', 'manage_guest_lists', 'view_incidents', 'manage_incidents', 'view_photos', 'approve_photos', 'view_standards', 'manage_standards', 'view_documents', 'manage_documents', 'view_reports', 'manage_org_settings', 'manage_budget', 'manage_housing', 'manage_nme', 'manage_tryouts', 'manage_vendors', 'manage_alumni', 'manage_philanthropy', 'manage_social', 'manage_governance', 'manage_study_hours', 'manage_points', 'manage_forms', 'manage_tasks', 'manage_club', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('treasurer', ARRAY['view_roster', 'view_payments', 'manage_payments', 'view_documents', 'manage_documents', 'view_reports', 'manage_budget', 'manage_housing', 'manage_philanthropy', 'manage_social', 'manage_forms', 'manage_tasks', 'manage_interchapter', 'view_team_dues']::text[]),
  ('secretary', ARRAY['view_roster', 'edit_roster', 'manage_events', 'view_documents', 'manage_documents', 'view_reports', 'manage_tryouts', 'manage_philanthropy', 'manage_social', 'manage_governance', 'manage_study_hours', 'manage_points', 'manage_forms', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('social_chair', ARRAY['view_roster', 'manage_events', 'manage_guest_lists', 'view_photos', 'approve_photos', 'view_documents', 'view_reports', 'manage_philanthropy', 'manage_social', 'manage_points', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('recruitment_chair', ARRAY['view_roster', 'view_recruitment', 'manage_recruitment', 'send_mass_texts', 'manage_events', 'view_photos', 'view_reports', 'manage_philanthropy', 'manage_social', 'manage_points', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('risk_manager', ARRAY['view_roster', 'manage_events', 'manage_guest_lists', 'view_incidents', 'manage_incidents', 'view_documents', 'manage_documents', 'view_reports', 'manage_philanthropy', 'manage_social', 'manage_points', 'manage_forms', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('philanthropy_chair', ARRAY['view_roster', 'manage_events', 'view_photos', 'view_documents', 'manage_documents', 'view_reports', 'manage_alumni', 'manage_philanthropy', 'manage_social', 'manage_points', 'manage_forms', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('alumni_chair', ARRAY['view_roster', 'view_documents', 'view_reports', 'manage_alumni', 'manage_philanthropy', 'manage_social', 'manage_tasks', 'manage_interchapter']::text[]),
  ('nme_chair', ARRAY['view_roster', 'manage_events', 'view_documents', 'manage_documents', 'view_reports', 'manage_nme', 'manage_philanthropy', 'manage_social', 'manage_points', 'manage_forms', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('standards_chair', ARRAY['view_roster', 'view_incidents', 'manage_incidents', 'view_standards', 'manage_standards', 'view_reports', 'manage_philanthropy', 'manage_social', 'manage_tasks', 'manage_interchapter']::text[]),
  ('pr_chair', ARRAY['view_roster', 'manage_events', 'view_photos', 'approve_photos', 'view_documents', 'view_reports', 'manage_philanthropy', 'manage_social', 'manage_points', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('advisor', ARRAY['view_roster', 'view_payments', 'view_incidents', 'manage_incidents', 'view_standards', 'manage_standards', 'view_documents', 'view_reports', 'manage_org_settings', 'view_injuries', 'manage_philanthropy', 'manage_social', 'manage_tasks', 'manage_interchapter', 'view_team_dues']::text[]),
  ('general_member', ARRAY['view_roster', 'view_photos', 'view_documents']::text[]),
  ('alumni', ARRAY['view_roster', 'view_photos']::text[]),
  ('parent', ARRAY[]::text[]),
  ('university_admin', ARRAY['view_roster', 'view_incidents', 'view_standards', 'view_reports']::text[]),
  ('captain', ARRAY['view_roster', 'edit_roster', 'manage_events', 'manage_guest_lists', 'view_photos', 'approve_photos', 'view_documents', 'manage_documents', 'view_reports', 'view_injuries', 'manage_injuries', 'manage_waivers', 'manage_tryouts', 'manage_travel', 'manage_equipment', 'manage_philanthropy', 'manage_social', 'manage_study_hours', 'manage_points', 'manage_forms', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter', 'view_team_dues']::text[]),
  ('co_captain', ARRAY['view_roster', 'edit_roster', 'manage_events', 'view_photos', 'view_documents', 'view_reports', 'view_injuries', 'manage_tryouts', 'manage_travel', 'manage_philanthropy', 'manage_social', 'manage_study_hours', 'manage_points', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter']::text[]),
  ('coach', ARRAY['view_roster', 'edit_roster', 'manage_events', 'view_reports', 'view_injuries', 'manage_injuries', 'manage_tryouts', 'manage_philanthropy', 'manage_social', 'manage_study_hours', 'manage_points', 'manage_tasks', 'send_announcements', 'scan_tickets', 'manage_interchapter', 'view_team_dues']::text[]),
  ('travel_coordinator', ARRAY['view_roster', 'view_reports', 'manage_waivers', 'manage_travel', 'manage_philanthropy', 'manage_social', 'manage_tasks', 'manage_interchapter']::text[]),
  ('equipment_manager', ARRAY['view_roster', 'view_reports', 'manage_equipment', 'manage_philanthropy', 'manage_social', 'manage_tasks', 'manage_interchapter']::text[]),
  ('safety_officer', ARRAY['view_roster', 'view_incidents', 'manage_incidents', 'view_reports', 'view_injuries', 'manage_injuries', 'manage_waivers', 'manage_philanthropy', 'manage_social', 'manage_tasks', 'manage_interchapter']::text[]),
  ('tryout_coordinator', ARRAY['view_roster', 'view_reports', 'manage_tryouts']::text[]),
  ('player', ARRAY['view_roster', 'view_photos', 'view_documents']::text[]),
  ('campus_rec_admin', ARRAY['view_roster', 'view_incidents', 'view_reports', 'manage_waivers']::text[])
) AS mapping(role, grants)
ON CONFLICT DO NOTHING;
