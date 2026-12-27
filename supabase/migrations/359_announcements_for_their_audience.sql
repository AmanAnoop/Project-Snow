-- Announcements reach the people they were posted for.
--
-- An announcement for officers, new members, members who owe dues or alumni is
-- read by that group, by officers (an officer role, a current seat, or the
-- send_announcements permission) and by its author. Its notification goes to
-- that group alone. One for everyone, with no group, or with a group this
-- file doesn't know, is read by and notifies the whole chapter as before.
-- The groups follow the ones the server sends to (lib/email.ts). Suspended
-- members keep reading what's for everyone but are not counted as officers,
-- matching is_org_officer.

-- The groups each member of one chapter is in, as 'org:group' keys.
-- Internal: not callable by signed-in people.
CREATE OR REPLACE FUNCTION public.announcement_member_keys(p_org_id uuid)
RETURNS TABLE (user_id uuid, key text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH m AS (
    SELECT om.user_id, om.role::text AS role, om.status::text AS status
    FROM public.org_members om
    WHERE om.org_id = p_org_id
      AND om.status::text NOT IN ('removed', 'pending_invite')
      AND om.user_id IS NOT NULL
  ), today AS (
    SELECT public.org_today(p_org_id) AS d
  )
  SELECT m.user_id, p_org_id::text || ':everyone' FROM m
  UNION
  SELECT m.user_id, p_org_id::text || ':staff' FROM m
  WHERE m.status <> 'suspended'
    AND m.role = ANY (ARRAY[
      'owner', 'president', 'vice_president', 'treasurer', 'secretary',
      'social_chair', 'recruitment_chair', 'risk_manager',
      'philanthropy_chair', 'alumni_chair', 'nme_chair',
      'standards_chair', 'pr_chair', 'advisor',
      'captain', 'co_captain', 'coach', 'travel_coordinator',
      'equipment_manager', 'safety_officer'])
  UNION
  SELECT h.holder, p_org_id::text || ':staff'
  FROM public.org_permission_holders(p_org_id, 'send_announcements') AS h(holder)
  UNION
  SELECT m.user_id, p_org_id::text || ':staff'
  FROM m
  JOIN public.org_position_holders ph ON ph.org_id = p_org_id AND ph.user_id = m.user_id
  CROSS JOIN today
  WHERE public.is_seat_eligible_status(m.status)
    AND (ph.starts_on IS NULL OR ph.starts_on <= today.d)
    AND (ph.ends_on IS NULL OR ph.ends_on > today.d)
  UNION
  SELECT m.user_id, p_org_id::text || ':' || CASE
      WHEN mp.membership_status = 'new_member' THEN 'new_members'
      WHEN mp.membership_status = 'alumni' THEN 'alumni' END
  FROM m
  JOIN public.member_profiles mp ON mp.org_id = p_org_id AND mp.user_id = m.user_id
  WHERE mp.membership_status IN ('new_member', 'alumni')
  UNION
  SELECT m.user_id, p_org_id::text || ':unpaid'
  FROM m
  JOIN public.member_profiles mp ON mp.org_id = p_org_id AND mp.user_id = m.user_id
  WHERE mp.membership_status IN ('active', 'new_member')
    AND mp.payment_status <> 'current';
$$;

REVOKE ALL ON FUNCTION public.announcement_member_keys(uuid) FROM PUBLIC, anon, authenticated;

-- The signed-in person's keys across their chapters. Run once per query.
CREATE OR REPLACE FUNCTION public.my_announcement_keys()
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT k.key
  FROM public.org_members om
  CROSS JOIN LATERAL public.announcement_member_keys(om.org_id) AS k
  WHERE om.user_id = (SELECT auth.uid())
    AND om.status::text NOT IN ('removed', 'pending_invite')
    AND k.user_id = (SELECT auth.uid());
$$;

REVOKE ALL ON FUNCTION public.my_announcement_keys() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_announcement_keys() TO authenticated;

-- Who an announcement is for, as keys: the whole chapter, or its groups.
CREATE OR REPLACE FUNCTION public.announcement_target_keys(p_org_id uuid, p_audience text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_audience IS NULL
      OR cardinality(p_audience) = 0
      OR EXISTS (SELECT 1 FROM unnest(p_audience) AS a(tag)
                 WHERE coalesce(a.tag, 'all') NOT IN ('officers', 'new_members', 'unpaid', 'alumni'))
      THEN ARRAY[p_org_id::text || ':everyone']
    ELSE ARRAY(SELECT DISTINCT p_org_id::text || ':' || CASE WHEN a.tag = 'officers' THEN 'staff' ELSE a.tag END
               FROM unnest(p_audience) AS a(tag))
  END;
$$;

GRANT EXECUTE ON FUNCTION public.announcement_target_keys(uuid, text[]) TO authenticated;

-- Replace whatever reading rule the table has with this one.
DO $$
DECLARE p record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'announcements' AND cmd = 'ALL') THEN
    RAISE EXCEPTION 'announcements has a FOR ALL policy; split it before migration 359';
  END IF;
  FOR p IN SELECT policyname FROM pg_policies
           WHERE schemaname = 'public' AND tablename = 'announcements'
             AND cmd = 'SELECT' AND permissive = 'PERMISSIVE'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.announcements', p.policyname);
  END LOOP;
END $$;

CREATE POLICY announcements_select ON public.announcements
  FOR SELECT TO authenticated
  USING (
    author_id = (SELECT auth.uid())
    OR (public.announcement_target_keys(org_id, audience) || (org_id::text || ':staff'))
       && ARRAY(SELECT public.my_announcement_keys())
  );

-- The notification for a new announcement goes to the people it is for.
CREATE OR REPLACE FUNCTION public.trg_notify_announcement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
  SELECT DISTINCT k.user_id, NEW.org_id, 'general', NEW.title, NEW.body, '/feed'
  FROM public.announcement_member_keys(NEW.org_id) AS k
  WHERE k.key = ANY (public.announcement_target_keys(NEW.org_id, NEW.audience));
  RETURN NEW;
END;
$$;
