-- 231: who may write in seven shared tables.
--
-- Reading is unchanged: every member of the chapter reads these tables.
-- Writing now follows the job:
--   transition_binders        any officer (manage_tasks, which every office has),
--                             and anyone holding a seat today can add theirs
--   governance_meetings       manage_governance, or manage_org_settings (the
--                             rule the schedule screen already uses)
--   coaching_notes            edit_roster (coach, captains, chapter leaders)
--   tournament_brackets       manage_events
--   sports_game_results       manage_events
--   interchapter_availability your own row, or manage_interchapter
--   club_service_hours        your own hours until they are approved, or
--                             edit_roster. Nobody approves their own.
-- Safe to run twice. Needs is_active_org_member() from migration 228.

DO $$
DECLARE
  pol record;
BEGIN
  -- Migrations 077 and 084 may have renamed or merged the earlier policies.
  FOR pol IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND permissive = 'PERMISSIVE'
      AND tablename IN ('transition_binders', 'governance_meetings', 'coaching_notes', 'tournament_brackets',
                        'sports_game_results', 'interchapter_availability', 'club_service_hours')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END;
$$;

-- ── Reading ──────────────────────────────────────────────────
CREATE POLICY transition_binders_select ON public.transition_binders FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY governance_meetings_select ON public.governance_meetings FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY coaching_notes_select ON public.coaching_notes FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY tournament_brackets_select ON public.tournament_brackets FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY sports_game_results_select ON public.sports_game_results FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY interchapter_availability_select ON public.interchapter_availability FOR SELECT TO authenticated USING (public.is_org_member(org_id));
CREATE POLICY club_service_hours_select ON public.club_service_hours FOR SELECT TO authenticated USING (public.is_org_member(org_id));

-- ── Officer binders ──────────────────────────────────────────
-- Someone with a seat but no office (a house manager) hands over a binder too.
CREATE OR REPLACE FUNCTION public.holds_org_seat(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_position_holders h
    JOIN public.org_members om ON om.org_id = h.org_id AND om.user_id = h.user_id
    WHERE h.org_id = p_org_id AND h.user_id = (SELECT auth.uid())
      AND public.is_seat_eligible_status(om.status::text)
      AND public.membership_has_live_support_access(om.id)
      AND (h.starts_on IS NULL OR h.starts_on <= public.org_today(p_org_id))
      AND (h.ends_on IS NULL OR h.ends_on > public.org_today(p_org_id))
  );
$$;
REVOKE ALL ON FUNCTION public.holds_org_seat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.holds_org_seat(uuid) TO authenticated, service_role;

CREATE POLICY transition_binders_insert ON public.transition_binders FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_tasks') OR public.holds_org_seat(org_id));
CREATE POLICY transition_binders_update ON public.transition_binders FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_tasks'))
  WITH CHECK (public.has_permission(org_id, 'manage_tasks'));
CREATE POLICY transition_binders_delete ON public.transition_binders FOR DELETE TO authenticated
  USING (public.has_permission(org_id, 'manage_tasks'));

-- ── Meetings ─────────────────────────────────────────────────
CREATE POLICY governance_meetings_insert ON public.governance_meetings FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_governance') OR public.has_permission(org_id, 'manage_org_settings'));
CREATE POLICY governance_meetings_update ON public.governance_meetings FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_governance') OR public.has_permission(org_id, 'manage_org_settings'))
  WITH CHECK (public.has_permission(org_id, 'manage_governance') OR public.has_permission(org_id, 'manage_org_settings'));
CREATE POLICY governance_meetings_delete ON public.governance_meetings FOR DELETE TO authenticated
  USING (public.has_permission(org_id, 'manage_governance') OR public.has_permission(org_id, 'manage_org_settings'));

-- ── Teams ────────────────────────────────────────────────────
CREATE POLICY coaching_notes_insert ON public.coaching_notes FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'edit_roster'));
CREATE POLICY coaching_notes_update ON public.coaching_notes FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'edit_roster')) WITH CHECK (public.has_permission(org_id, 'edit_roster'));
CREATE POLICY coaching_notes_delete ON public.coaching_notes FOR DELETE TO authenticated
  USING (public.has_permission(org_id, 'edit_roster'));

CREATE POLICY tournament_brackets_insert ON public.tournament_brackets FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_events'));
CREATE POLICY tournament_brackets_update ON public.tournament_brackets FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_events')) WITH CHECK (public.has_permission(org_id, 'manage_events'));
CREATE POLICY tournament_brackets_delete ON public.tournament_brackets FOR DELETE TO authenticated
  USING (public.has_permission(org_id, 'manage_events'));

CREATE POLICY sports_game_results_insert ON public.sports_game_results FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_events'));
CREATE POLICY sports_game_results_update ON public.sports_game_results FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_events')) WITH CHECK (public.has_permission(org_id, 'manage_events'));
CREATE POLICY sports_game_results_delete ON public.sports_game_results FOR DELETE TO authenticated
  USING (public.has_permission(org_id, 'manage_events'));

-- ── Availability for joint events ────────────────────────────
CREATE POLICY interchapter_availability_insert ON public.interchapter_availability FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'manage_interchapter')
    OR (user_id = (SELECT auth.uid()) AND public.is_active_org_member(org_id)));
CREATE POLICY interchapter_availability_update ON public.interchapter_availability FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_interchapter')
    OR (user_id = (SELECT auth.uid()) AND public.is_active_org_member(org_id)))
  WITH CHECK (public.has_permission(org_id, 'manage_interchapter')
    OR (user_id = (SELECT auth.uid()) AND public.is_active_org_member(org_id)));
CREATE POLICY interchapter_availability_delete ON public.interchapter_availability FOR DELETE TO authenticated
  USING (public.has_permission(org_id, 'manage_interchapter')
    OR (user_id = (SELECT auth.uid()) AND public.is_active_org_member(org_id)));

-- ── Club service hours ───────────────────────────────────────
ALTER TABLE public.club_service_hours
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_club_service_hours_verified_by ON public.club_service_hours (verified_by);

CREATE OR REPLACE FUNCTION public.club_service_hours_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_officer boolean;
  v_own boolean;
BEGIN
  IF NOT public.is_end_user_session() THEN
    RETURN NEW;
  END IF;
  v_officer := public.has_permission(NEW.org_id, 'edit_roster');

  IF TG_OP = 'INSERT' THEN
    -- A member who names nobody is logging their own hours.
    IF NEW.member_id IS NULL AND NOT v_officer THEN
      SELECT mp.id INTO NEW.member_id FROM public.member_profiles mp
      WHERE mp.org_id = NEW.org_id AND mp.user_id = v_uid LIMIT 1;
    END IF;
    v_own := public.is_own_member_profile(NEW.member_id, NEW.org_id);
    -- Hours an officer logs for someone else are approved at once, as before.
    -- An officer's own wait for another officer.
    NEW.verified := coalesce(NEW.verified, false) AND v_officer AND NOT v_own;
    NEW.verified_by := CASE WHEN NEW.verified THEN v_uid END;
    NEW.verified_at := CASE WHEN NEW.verified THEN now() END;
    RETURN NEW;
  END IF;

  v_own := public.is_own_member_profile(NEW.member_id, NEW.org_id) OR public.is_own_member_profile(OLD.member_id, OLD.org_id);
  NEW.verified := coalesce(NEW.verified, false);
  IF NEW.verified AND NOT v_officer THEN
    RAISE EXCEPTION 'An officer has to approve these hours.' USING ERRCODE = '42501';
  END IF;
  IF NEW.verified AND v_own AND (NOT coalesce(OLD.verified, false)
      OR NEW.hours IS DISTINCT FROM OLD.hours OR NEW.member_id IS DISTINCT FROM OLD.member_id) THEN
    RAISE EXCEPTION 'Another officer has to approve your own hours.' USING ERRCODE = '42501';
  END IF;
  IF NEW.verified AND NOT coalesce(OLD.verified, false) THEN
    NEW.verified_by := v_uid;
    NEW.verified_at := now();
  ELSIF NEW.verified THEN
    NEW.verified_by := OLD.verified_by;
    NEW.verified_at := OLD.verified_at;
  ELSE
    NEW.verified_by := NULL;
    NEW.verified_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.club_service_hours_approval() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS club_service_hours_approval ON public.club_service_hours;
CREATE TRIGGER club_service_hours_approval BEFORE INSERT OR UPDATE ON public.club_service_hours
  FOR EACH ROW EXECUTE FUNCTION public.club_service_hours_approval();

CREATE POLICY club_service_hours_insert ON public.club_service_hours FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(org_id, 'edit_roster')
    OR (public.is_active_org_member(org_id) AND public.is_own_member_profile(member_id, org_id)));
CREATE POLICY club_service_hours_update ON public.club_service_hours FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'edit_roster')
    OR (public.is_active_org_member(org_id) AND public.is_own_member_profile(member_id, org_id) AND verified IS NOT TRUE))
  WITH CHECK (public.has_permission(org_id, 'edit_roster')
    OR (public.is_active_org_member(org_id) AND public.is_own_member_profile(member_id, org_id) AND verified IS NOT TRUE));
CREATE POLICY club_service_hours_delete ON public.club_service_hours FOR DELETE TO authenticated
  USING (public.has_permission(org_id, 'edit_roster')
    OR (public.is_active_org_member(org_id) AND public.is_own_member_profile(member_id, org_id) AND verified IS NOT TRUE));
