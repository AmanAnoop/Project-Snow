-- 232: who reads donor contacts, club applications and team waivers.
--
--   donations                     every member still reads amounts, so totals and
--                                 progress work. Names, emails and messages come
--                                 from donor_contacts(), for view_donors.
--   club_membership_applications  the club's officers
--   sports_waivers                the player, and the team's officers
--
-- "Officers" is view_reports or edit_roster: the rule the waivers screen
-- already uses. Who may write is unchanged. Safe to run twice.

-- ── 1. A permission for donor contacts ───────────────────────
-- The same people who may record a cash gift (/api/philanthropy/donate).
INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('view_donors', 'View donor contact details', true, true)
ON CONFLICT (key) DO UPDATE SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;
INSERT INTO public.role_permissions (role, permission) VALUES
  ('owner', 'view_donors'), ('president', 'view_donors'), ('vice_president', 'view_donors'),
  ('treasurer', 'view_donors'), ('philanthropy_chair', 'view_donors')
ON CONFLICT DO NOTHING;

-- ── 2. Donations ─────────────────────────────────────────────
-- A column added to donations later is not readable by signed-in people until
-- it is granted here too.
REVOKE SELECT ON public.donations FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, campaign_id, org_id, amount, is_anonymous, created_at) ON public.donations TO authenticated;

CREATE OR REPLACE FUNCTION public.donor_contacts(p_org_id uuid)
RETURNS TABLE (
  donation_id uuid, campaign_id uuid, amount numeric, created_at timestamptz,
  is_anonymous boolean, donor_name text, donor_email text, message text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  -- A gift marked anonymous shows its name only to people who handle payments.
  WITH me AS (
    SELECT public.has_permission(p_org_id, 'view_donors') AS allowed,
           public.has_permission(p_org_id, 'manage_payments') AS finance
  )
  SELECT d.id, d.campaign_id, d.amount, d.created_at, coalesce(d.is_anonymous, false),
         CASE WHEN me.finance OR d.is_anonymous IS NOT TRUE THEN d.donor_name ELSE 'Anonymous' END,
         CASE WHEN me.finance OR d.is_anonymous IS NOT TRUE THEN d.donor_email END,
         d.message
  FROM public.donations d, me
  WHERE d.org_id = p_org_id AND me.allowed
  ORDER BY d.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.donor_contacts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.donor_contacts(uuid) TO authenticated, service_role;

-- ── 3. Applications and waivers ──────────────────────────────
DO $$
DECLARE
  pol record;
BEGIN
  -- Migrations 077 and 084 may have renamed or merged the read policies.
  FOR pol IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND cmd = 'SELECT'
      AND tablename IN ('club_membership_applications', 'sports_waivers')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END;
$$;

CREATE POLICY club_membership_applications_select ON public.club_membership_applications FOR SELECT TO authenticated
  USING (public.has_permission(org_id, 'view_reports') OR public.has_permission(org_id, 'edit_roster'));

CREATE POLICY sports_waivers_select ON public.sports_waivers FOR SELECT TO authenticated
  USING (public.has_permission(org_id, 'view_reports') OR public.has_permission(org_id, 'edit_roster')
    OR (public.is_org_member(org_id) AND public.is_own_member_profile(member_id, org_id)));
