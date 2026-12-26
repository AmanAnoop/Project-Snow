-- 228: one rule for who counts as an active officer.
--
-- org_role() answers "what role does this person hold here today?" and now has
-- the same membership rule as has_permission() (migration 101): not removed,
-- not only invited, not suspended, and any support access still running. Every
-- officer check below asks it, so the rule is written once.
--
-- Who can do what: the role lists are unchanged. A suspended person has no
-- officer access until they are active again. They stay a member:
-- is_org_member() is unchanged, so their own dues, their own details and
-- reporting an incident all keep working.
-- Safe to run twice.

-- ── 1. The rule ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.org_role(p_org_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT om.role::text FROM public.org_members om
  WHERE om.org_id = p_org_id
    AND om.user_id = (SELECT auth.uid())
    AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
    AND public.membership_has_live_support_access(om.id)
  LIMIT 1;
$$;

-- For rules that need an active member, whatever their role.
CREATE OR REPLACE FUNCTION public.is_active_org_member(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.org_role(p_org_id) IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.is_active_org_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_org_member(uuid) TO authenticated, service_role;

-- ── 2. The officer checks ────────────────────────────────────
-- Always true or false, never null: callers write IF NOT org_role_in(...).
CREATE OR REPLACE FUNCTION public.org_role_in(p_org_id uuid, p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(public.org_role(p_org_id) = ANY (p_roles), false);
$$;

CREATE OR REPLACE FUNCTION public.is_org_officer(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.org_role_in(p_org_id, ARRAY[
    'owner', 'president', 'vice_president', 'treasurer', 'secretary',
    'social_chair', 'recruitment_chair', 'risk_manager',
    'philanthropy_chair', 'alumni_chair', 'nme_chair',
    'standards_chair', 'pr_chair', 'advisor',
    'captain', 'co_captain', 'coach', 'travel_coordinator',
    'equipment_manager', 'safety_officer']);
$$;

CREATE OR REPLACE FUNCTION public.is_org_admin(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.org_role_in(p_org_id, ARRAY['owner', 'president', 'advisor']);
$$;

CREATE OR REPLACE FUNCTION public.is_org_president_or_owner(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.org_role_in(p_org_id, ARRAY['owner', 'president']);
$$;

CREATE OR REPLACE FUNCTION public.is_org_owner(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.org_role_in(p_org_id, ARRAY['owner']);
$$;

CREATE OR REPLACE FUNCTION public.is_org_finance_officer(oid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.org_role_in(oid, ARRAY['owner', 'president', 'vice_president', 'treasurer']);
$$;

CREATE OR REPLACE FUNCTION public.is_org_budget_editor(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.org_role_in(p_org_id, ARRAY[
    'owner', 'president', 'vice_president', 'treasurer',
    'captain', 'co_captain', 'coach', 'travel_coordinator']);
$$;

CREATE OR REPLACE FUNCTION public.can_view_org_payments(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.org_role_in(p_org_id, ARRAY[
    'owner', 'president', 'vice_president', 'treasurer', 'advisor', 'coach', 'captain']);
$$;

-- ── 3. Rules that look up the role themselves ────────────────
-- These tables are for officers only. A restrictive rule is added to whatever
-- else allows the write, so it holds whichever rule let the person in.
DROP POLICY IF EXISTS pnm_relationships_active_only ON public.pnm_relationships;
CREATE POLICY pnm_relationships_active_only ON public.pnm_relationships
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.pnm_leads p
    WHERE p.id = pnm_relationships.pnm_id AND public.is_active_org_member(p.org_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.pnm_leads p
    WHERE p.id = pnm_relationships.pnm_id AND public.is_active_org_member(p.org_id)));

DROP POLICY IF EXISTS pnm_rush_matches_active_only ON public.pnm_rush_matches;
CREATE POLICY pnm_rush_matches_active_only ON public.pnm_rush_matches
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.is_active_org_member(org_id))
  WITH CHECK (public.is_active_org_member(org_id));

DROP POLICY IF EXISTS pnm_enrichment_logs_active_only ON public.pnm_enrichment_logs;
CREATE POLICY pnm_enrichment_logs_active_only ON public.pnm_enrichment_logs
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.is_active_org_member(org_id))
  WITH CHECK (public.is_active_org_member(org_id));

-- Taking back a risk approval.
DROP POLICY IF EXISTS risk_approvals_delete_active_only ON public.risk_approvals;
CREATE POLICY risk_approvals_delete_active_only ON public.risk_approvals
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.is_active_org_member(org_id));

-- An event waits for an advisor's approval only while an advisor can give it.
CREATE OR REPLACE FUNCTION public.risk_approvals_needed(p_checklist_id uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE WHEN coalesce(rc.tier, 'low') = 'low' THEN ARRAY['risk_manager']
    WHEN EXISTS (SELECT 1 FROM public.org_members om WHERE om.org_id = rc.org_id AND om.role::text = 'advisor'
                 AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')) THEN ARRAY['president', 'advisor']
    ELSE ARRAY['president'] END
  FROM public.risk_checklists rc WHERE rc.id = p_checklist_id;
$$;

-- ── 4. Seats given by invite or handoff ──────────────────────
-- Both are the functions from migrations 214 and 215. The only change is that
-- the person who gave the seat must not be suspended (and, in a handoff, that a
-- suspended owner does not count as the owner who stays).
CREATE OR REPLACE FUNCTION public.accept_officer_invite(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_inv public.org_officer_invites%ROWTYPE;
  v_email text;
  v_confirmed boolean;
  v_match uuid;
  v_how text;
  v_title text;
  v_org_type text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv FROM public.org_officer_invites
  WHERE token_hash = encode(extensions.digest(btrim(coalesce(p_token, '')), 'sha256'), 'hex')
  FOR UPDATE;
  IF v_inv.id IS NULL THEN
    RAISE EXCEPTION 'invite_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'invite_used' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'invite_revoked' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'invite_expired' USING ERRCODE = 'P0001';
  END IF;

  -- The person who sent it must still be allowed to give this seat.
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members om
    JOIN public.org_positions p ON p.id = v_inv.position_id
    WHERE om.org_id = v_inv.org_id AND om.user_id = v_inv.created_by
      AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
      AND (om.role = 'owner' OR (om.role = 'president' AND p.key <> 'owner'))
  ) THEN
    RAISE EXCEPTION 'invite_revoked' USING ERRCODE = 'P0001';
  END IF;

  SELECT lower(u.email), u.email_confirmed_at IS NOT NULL INTO v_email, v_confirmed
  FROM auth.users u WHERE u.id = v_uid;
  IF NOT coalesce(v_confirmed, false) OR v_email IS DISTINCT FROM v_inv.email THEN
    RAISE EXCEPTION 'invite_wrong_account' USING ERRCODE = 'P0001';
  END IF;

  -- Become a member first if needed (an unclaimed roster entry with this email
  -- is taken over).
  SELECT mp.id INTO v_match FROM public.member_profiles mp
  WHERE mp.org_id = v_inv.org_id AND mp.user_id IS NULL AND lower(mp.email) = v_email
    AND mp.membership_status::text <> 'removed'
  ORDER BY mp.created_at LIMIT 1;
  PERFORM public._join_as_general_member(v_inv.org_id, v_uid, v_match);

  -- Alumni, inactive or suspended members cannot hold a seat.
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = v_inv.org_id AND om.user_id = v_uid
      AND public.is_seat_eligible_status(om.status::text)
  ) THEN
    RAISE EXCEPTION 'invite_not_eligible' USING ERRCODE = 'P0001';
  END IF;

  v_how := public._give_seat(v_inv.org_id, v_inv.position_id, v_uid, NULL);

  UPDATE public.org_officer_invites
     SET accepted_at = now(), accepted_by = v_uid
   WHERE id = v_inv.id;

  SELECT p.title INTO v_title FROM public.org_positions p WHERE p.id = v_inv.position_id;
  SELECT o.type::text INTO v_org_type FROM public.organizations o WHERE o.id = v_inv.org_id;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (v_inv.org_id, v_uid, 'officer_invite_accepted', 'org_officer_invites', v_inv.id::text,
          jsonb_build_object('seat_title', v_title, 'given_as', v_how));

  IF v_inv.created_by IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (v_inv.created_by, v_inv.org_id, 'general',
            left(coalesce(v_title, 'A seat') || ' invite accepted', 200),
            'They now hold the seat.', '/settings');
  END IF;

  RETURN jsonb_build_object('org_id', v_inv.org_id, 'org_type', v_org_type, 'seat_title', v_title);
END;
$$;

CREATE OR REPLACE FUNCTION public._run_seat_handoff(p_handoff_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_h public.org_seat_handoffs%ROWTYPE;
  v_key text;
  v_title text;
  v_today date;
  v_from_role text;
  v_to_status text;
  v_how text;
  v_binder uuid;
  v_from_name text;
  v_tasks int;
  v_result jsonb;
BEGIN
  SELECT * INTO v_h FROM public.org_seat_handoffs WHERE id = p_handoff_id FOR UPDATE;
  IF v_h.id IS NULL OR v_h.status <> 'scheduled' THEN
    RETURN NULL;
  END IF;
  v_today := public.org_today(v_h.org_id);

  SELECT p.key, p.title INTO v_key, v_title FROM public.org_positions p WHERE p.id = v_h.position_id;

  -- Whoever confirmed it must still be allowed to: a president who has since
  -- handed off their own seat cannot have older handoffs go through.
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = v_h.org_id AND om.user_id = v_h.confirmed_by
      AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
      AND (om.role = 'owner' OR (om.role = 'president' AND v_key <> 'owner'))
  ) THEN
    UPDATE public.org_seat_handoffs
       SET status = 'failed', completed_at = now(),
           result = jsonb_build_object('reason', 'The person who confirmed it no longer leads the chapter. Confirm it again.')
     WHERE id = v_h.id;
    RETURN jsonb_build_object('status', 'failed');
  END IF;

  SELECT om.status::text INTO v_to_status FROM public.org_members om
  WHERE om.org_id = v_h.org_id AND om.user_id = v_h.to_user_id;
  IF v_to_status IS NULL OR NOT public.is_seat_eligible_status(v_to_status) THEN
    UPDATE public.org_seat_handoffs
       SET status = 'failed', completed_at = now(),
           result = jsonb_build_object('reason', 'The incoming person is no longer an active member.')
     WHERE id = v_h.id;
    RETURN jsonb_build_object('status', 'failed');
  END IF;

  -- 1. Incoming person takes the seat (first, so an owner seat is never empty).
  v_how := public._give_seat(v_h.org_id, v_h.position_id, v_h.to_user_id, v_today);

  -- 2. Outgoing person leaves it.
  IF v_h.from_user_id IS NOT NULL AND v_h.from_user_id <> v_h.to_user_id THEN
    SELECT om.role INTO v_from_role FROM public.org_members om
    WHERE om.org_id = v_h.org_id AND om.user_id = v_h.from_user_id;
    IF v_from_role = v_key THEN
      -- Never leave the chapter without an owner.
      IF v_key = 'owner' AND NOT EXISTS (
        SELECT 1 FROM public.org_members om
        WHERE om.org_id = v_h.org_id AND om.role = 'owner'
          AND om.user_id <> v_h.from_user_id
          AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
      ) THEN
        RAISE EXCEPTION 'handoff_would_leave_no_owner' USING ERRCODE = 'P0001';
      END IF;
      PERFORM public._set_membership(v_h.org_id, v_h.from_user_id, 'general_member', NULL);
    END IF;
    UPDATE public.org_position_holders h
       SET ends_on = greatest(v_today, coalesce(h.starts_on, v_today))
     WHERE h.position_id = v_h.position_id AND h.user_id = v_h.from_user_id
       AND (h.ends_on IS NULL OR h.ends_on > v_today);
  END IF;

  -- 3. Open tasks of the seat go to the newest holder.
  v_tasks := public.sync_position_tasks(v_h.position_id, v_h.confirmed_by);

  -- 4. The binder.
  SELECT coalesce(nullif(mp.full_name, ''), 'The previous officer') INTO v_from_name
  FROM public.member_profiles mp
  WHERE mp.org_id = v_h.org_id AND mp.user_id = v_h.from_user_id LIMIT 1;

  SELECT b.id INTO v_binder FROM public.transition_binders b
  WHERE b.org_id = v_h.org_id AND b.role = v_key
  ORDER BY b.updated_at DESC NULLS LAST, b.created_at DESC LIMIT 1;
  IF v_binder IS NULL THEN
    INSERT INTO public.transition_binders (org_id, role, outgoing_officer_id, outgoing_name, year)
    VALUES (v_h.org_id, v_key, v_h.from_user_id, v_from_name,
            extract(year FROM v_today)::int)
    RETURNING id INTO v_binder;
  ELSIF v_h.from_user_id IS NOT NULL THEN
    UPDATE public.transition_binders
       SET outgoing_officer_id = coalesce(outgoing_officer_id, v_h.from_user_id),
           outgoing_name = coalesce(nullif(outgoing_name, ''), v_from_name)
     WHERE id = v_binder;
  END IF;

  v_result := jsonb_build_object(
    'seat_title', v_title, 'given_as', v_how, 'tasks_moved', v_tasks, 'binder_id', v_binder
  );
  UPDATE public.org_seat_handoffs
     SET status = 'done', completed_at = now(), result = v_result
   WHERE id = v_h.id;

  INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
  VALUES (v_h.to_user_id, v_h.org_id, 'general',
          left('You are now ' || coalesce(v_title, 'an officer'), 200),
          left(format('The seat, %s open task%s and the officer binder are yours.',
                      v_tasks, CASE WHEN v_tasks = 1 THEN '' ELSE 's' END), 500),
          '/dashboard');
  IF v_h.from_user_id IS NOT NULL AND v_h.from_user_id <> v_h.to_user_id THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (v_h.from_user_id, v_h.org_id, 'general',
            left(coalesce(v_title, 'Your seat') || ' was handed over', 200),
            'Thank you for serving. Your officer access for this seat has ended.', '/dashboard');
  END IF;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (v_h.org_id, v_h.confirmed_by, 'seat_handoff_done', 'org_seat_handoffs', v_h.id::text, v_result);

  RETURN v_result;
END;
$$;
