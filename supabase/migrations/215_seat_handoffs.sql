-- 215: Handoff night. One step moves a seat to the next person on a chosen
-- date, with its open tasks, the approvals that follow the role, and the
-- officer binder. The president or an owner confirms it.
--
-- How it moves things:
--   * Role seats (treasurer, social chair, ...): the outgoing person goes back
--     to general member and the incoming person takes the role. Existing
--     triggers then end the old seat, start the new one and move the seat's
--     open tasks. Approvals in TouseOS follow the role, so they move too.
--     If the incoming person held another role seat, they leave it for this
--     one. An incoming owner or president keeps that role and is added as a
--     holder of this seat.
--   * Other seats: the old holder's seat ends and the new holder's starts.
--   * The binder: the seat's latest binder records who handed it over, or a
--     blank one is started for the incoming person to read and fill in.
-- A handoff dated in the future waits; run_due_seat_handoffs() carries it out
-- once the date comes (the app calls it when an officer opens Home).
--
-- Only an owner can hand off the owner seat. The incoming owner is promoted
-- before the outgoing one is changed, so there is always an owner.
--
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public.org_seat_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  position_id uuid NOT NULL REFERENCES public.org_positions(id) ON DELETE CASCADE,
  from_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  to_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  effective_on date NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'cancelled', 'failed')),
  confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  cancelled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  result jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_org_seat_handoffs_due ON public.org_seat_handoffs (org_id, status, effective_on);
CREATE INDEX IF NOT EXISTS idx_org_seat_handoffs_position ON public.org_seat_handoffs (position_id);
CREATE INDEX IF NOT EXISTS idx_org_seat_handoffs_from ON public.org_seat_handoffs (from_user_id);
CREATE INDEX IF NOT EXISTS idx_org_seat_handoffs_to ON public.org_seat_handoffs (to_user_id);
CREATE INDEX IF NOT EXISTS idx_org_seat_handoffs_confirmed_by ON public.org_seat_handoffs (confirmed_by);
CREATE INDEX IF NOT EXISTS idx_org_seat_handoffs_cancelled_by ON public.org_seat_handoffs (cancelled_by);
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_seat_handoffs_open
  ON public.org_seat_handoffs (position_id) WHERE status = 'scheduled';

ALTER TABLE public.org_seat_handoffs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_seat_handoffs_select ON public.org_seat_handoffs;
CREATE POLICY org_seat_handoffs_select ON public.org_seat_handoffs
  FOR SELECT TO authenticated
  USING (
    public.is_org_president_or_owner(org_id)
    OR from_user_id = (SELECT auth.uid())
    OR to_user_id = (SELECT auth.uid())
  );
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.org_seat_handoffs FROM anon, authenticated;

-- Carries out one scheduled handoff. Internal: callers check access and date.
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
      AND om.status::text NOT IN ('removed', 'pending_invite')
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
          AND om.status::text NOT IN ('removed', 'pending_invite')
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
REVOKE ALL ON FUNCTION public._run_seat_handoff(uuid) FROM PUBLIC, anon, authenticated;

-- President or owner: confirm a handoff. Runs now when the date is today or
-- earlier; otherwise waits for the date.
CREATE OR REPLACE FUNCTION public.schedule_seat_handoff(
  p_org_id uuid,
  p_position_id uuid,
  p_to_user_id uuid,
  p_effective_on date,
  p_from_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_key text;
  v_from uuid := p_from_user_id;
  v_id uuid;
  v_result jsonb;
  v_today date := public.org_today(p_org_id);
BEGIN
  IF NOT public.is_org_president_or_owner(p_org_id) THEN
    RAISE EXCEPTION 'Only the president or an owner can confirm a handoff' USING ERRCODE = '42501';
  END IF;
  SELECT p.key INTO v_key FROM public.org_positions p WHERE p.id = p_position_id AND p.org_id = p_org_id;
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'seat_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF v_key = 'owner' AND public.org_role(p_org_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only an owner can hand off the owner seat' USING ERRCODE = '42501';
  END IF;
  IF p_effective_on IS NULL OR p_effective_on > v_today + 365 THEN
    RAISE EXCEPTION 'handoff_bad_date' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = p_org_id AND om.user_id = p_to_user_id
      AND public.is_seat_eligible_status(om.status::text)
  ) THEN
    RAISE EXCEPTION 'handoff_not_member' USING ERRCODE = 'P0001';
  END IF;

  -- Default outgoing person: the seat's current holder.
  IF v_from IS NULL THEN
    SELECT u INTO v_from FROM public.org_position_user_ids(p_org_id, v_key) u
    WHERE u <> p_to_user_id LIMIT 1;
  END IF;
  IF v_from IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.org_members om WHERE om.org_id = p_org_id AND om.user_id = v_from
  ) THEN
    RAISE EXCEPTION 'handoff_not_member' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (SELECT 1 FROM public.org_seat_handoffs WHERE position_id = p_position_id AND status = 'scheduled') THEN
    RAISE EXCEPTION 'handoff_already_scheduled' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.org_seat_handoffs (org_id, position_id, from_user_id, to_user_id, effective_on, confirmed_by)
  VALUES (p_org_id, p_position_id, v_from, p_to_user_id, greatest(p_effective_on, v_today), v_uid)
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (p_org_id, v_uid, 'seat_handoff_confirmed', 'org_seat_handoffs', v_id::text,
          jsonb_build_object('seat', v_key, 'effective_on', greatest(p_effective_on, v_today)));

  IF p_effective_on <= v_today THEN
    v_result := public._run_seat_handoff(v_id);
  END IF;

  RETURN jsonb_build_object('id', v_id, 'ran', p_effective_on <= v_today, 'result', v_result);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_seat_handoff(p_handoff_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.org_seat_handoffs WHERE id = p_handoff_id;
  IF v_org IS NULL OR NOT public.is_org_president_or_owner(v_org) THEN
    RAISE EXCEPTION 'Handoff not found' USING ERRCODE = '42501';
  END IF;
  UPDATE public.org_seat_handoffs
     SET status = 'cancelled', cancelled_by = (SELECT auth.uid()), completed_at = now()
   WHERE id = p_handoff_id AND status = 'scheduled';
  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id)
  VALUES (v_org, (SELECT auth.uid()), 'seat_handoff_cancelled', 'org_seat_handoffs', p_handoff_id::text);
END;
$$;

-- Carries out every confirmed handoff whose date has come. Any active member
-- of the chapter (or the server) may trigger it: it only does what the
-- president or owner already confirmed.
CREATE OR REPLACE FUNCTION public.run_due_seat_handoffs(p_org_id uuid)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_n int := 0;
BEGIN
  IF current_setting('role', true) IN ('authenticated', 'anon') AND NOT public.is_org_member(p_org_id) THEN
    RETURN 0;
  END IF;
  FOR v_id IN
    SELECT h.id FROM public.org_seat_handoffs h
    WHERE h.org_id = p_org_id AND h.status = 'scheduled'
      AND h.effective_on <= public.org_today(p_org_id)
    ORDER BY h.effective_on, h.created_at
  LOOP
    IF public._run_seat_handoff(v_id) IS NOT NULL THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_seat_handoff(uuid, uuid, uuid, date, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_seat_handoff(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.run_due_seat_handoffs(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_seat_handoff(uuid, uuid, uuid, date, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_seat_handoff(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.run_due_seat_handoffs(uuid) TO authenticated, service_role;
