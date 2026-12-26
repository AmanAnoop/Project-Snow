-- Agent 14: roster editing follows the shared permission check.
--
-- is_roster_editor() (migration 212) listed the roles that held edit_roster in
-- lib/permissions.ts. The permission foundation (migrations 100-106) is now
-- in place, so it asks has_permission(org, 'edit_roster') instead. That is the
-- same set of roles (owner, president, vice president, secretary, captain,
-- co-captain, coach), plus anyone whose active seat holds edit_roster.
-- Suspended members, who the old list let through, no longer pass.
--
-- Everything that used is_roster_editor() keeps working unchanged: roster
-- import and undo, join night links and join requests, and their read rules.
--
-- Safe to run twice.

CREATE OR REPLACE FUNCTION public.is_roster_editor(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_permission(p_org_id, 'edit_roster');
$$;

REVOKE ALL ON FUNCTION public.is_roster_editor(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_roster_editor(uuid) TO authenticated, service_role;
