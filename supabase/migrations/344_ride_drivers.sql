-- Safe Rides: drivers, dispatch and running the night (#273). Add-only, safe to run twice.
-- Needs 342. Behind the safe_rides switch.

-- When a driver said they can't keep driving.
ALTER TABLE public.ride_drivers ADD COLUMN IF NOT EXISTS problem_at timestamptz;

-- Riders who aren't in the car yet go back in line, first, because the wait wasn't their doing.
CREATE OR REPLACE FUNCTION public.ride_release_driver(p_driver_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_run uuid := (SELECT n.id FROM public.ride_runs n WHERE n.driver_id = p_driver_id AND n.finished_at IS NULL);
BEGIN
  UPDATE public.ride_requests SET status = 'waiting', run_id = NULL, drop_order = NULL, assigned_at = NULL, arrived_at = NULL,
    front_at = coalesce(front_at, now()), front_reason = coalesce(front_reason, 'Their car couldn''t come')
  WHERE run_id = v_run AND status IN ('assigned', 'arrived');
  PERFORM public.ride_finish_empty_run(v_run);
END;
$$;

-- A member offers to drive tonight. An officer still approves each driver for each event.
CREATE OR REPLACE FUNCTION public.ride_driver_sign_up(p_event_id uuid, p_first_name text, p_phone text, p_car text, p_seats integer, p_confirmed boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid; v_id uuid;
BEGIN
  SELECT v.org_id INTO v_org FROM public.ride_events v WHERE v.event_id = p_event_id FOR UPDATE;
  IF v_org IS NULL OR NOT public.ride_is_open(p_event_id) OR NOT EXISTS (
    SELECT 1 WHERE (SELECT auth.uid()) IS NOT NULL AND public.ride_may_drive(v_org, (SELECT auth.uid()), NULL)) THEN
    RAISE EXCEPTION 'You can''t drive for this event.' USING ERRCODE = '42501';
  END IF;
  IF p_confirmed IS NOT TRUE THEN
    RAISE EXCEPTION 'Confirm that you are sober, licensed and insured.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ride_drivers d JOIN public.ride_runs n ON n.driver_id = d.id AND n.finished_at IS NULL WHERE d.event_id = p_event_id AND d.user_id = (SELECT auth.uid())) THEN
    RAISE EXCEPTION 'Finish this drive first.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.ride_drivers AS d (event_id, user_id, first_name, phone, car, seats, confirmed_at)
  VALUES (p_event_id, (SELECT auth.uid()), btrim(p_first_name), p_phone, btrim(p_car), p_seats, now())
  ON CONFLICT (event_id, user_id) DO UPDATE SET first_name = excluded.first_name, phone = excluded.phone, car = excluded.car, seats = excluded.seats, confirmed_at = now(),
    -- Someone an officer stopped is approved again before they drive again.
    approved_at = CASE WHEN d.ended_at IS NULL THEN d.approved_at END, approved_by = CASE WHEN d.ended_at IS NULL THEN d.approved_by END,
    on_duty = d.on_duty AND d.ended_at IS NULL, ended_at = NULL
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- The driver's own switch: on, off for a break, back at the pickup point, or a problem.
CREATE OR REPLACE FUNCTION public.ride_driver_duty(p_event_id uuid, p_token_hash text, p_action text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.ride_drivers := public.ride_driver_for(p_event_id, p_token_hash);
BEGIN
  IF d.id IS NULL OR d.approved_at IS NULL OR d.confirmed_at IS NULL OR d.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'You aren''t driving for this event.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.ride_events v WHERE v.event_id = d.event_id FOR UPDATE;
  IF p_action = 'on' THEN
    UPDATE public.ride_drivers SET on_duty = true, problem_at = NULL, back_at = CASE WHEN on_duty THEN back_at END WHERE id = d.id;
  ELSIF p_action = 'off' THEN
    UPDATE public.ride_drivers SET on_duty = false WHERE id = d.id;
  ELSIF p_action = 'back' THEN
    UPDATE public.ride_drivers SET back_at = NULL WHERE id = d.id AND NOT EXISTS (SELECT 1 FROM public.ride_runs n WHERE n.driver_id = d.id AND n.finished_at IS NULL);
  ELSIF p_action = 'problem' THEN
    UPDATE public.ride_drivers SET on_duty = false, problem_at = now() WHERE id = d.id;
    PERFORM public.ride_release_driver(d.id);
  ELSE
    RAISE EXCEPTION 'That step doesn''t fit right now. Refresh and try again.' USING ERRCODE = 'P0001';
  END IF;
  RETURN d.event_id;
END;
$$;

-- An officer approves a driver, or stops them.
CREATE OR REPLACE FUNCTION public.ride_set_driver(p_driver_id uuid, p_action text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid := (SELECT d.event_id FROM public.ride_drivers d WHERE d.id = p_driver_id);
BEGIN
  PERFORM public.ride_check_officer(v_event);
  PERFORM 1 FROM public.ride_events v WHERE v.event_id = v_event FOR UPDATE;
  IF p_action = 'approve' THEN
    UPDATE public.ride_drivers SET approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, (SELECT auth.uid())) WHERE id = p_driver_id AND confirmed_at IS NOT NULL AND ended_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'They haven''t confirmed their car for tonight yet.' USING ERRCODE = 'P0001'; END IF;
  ELSIF p_action = 'end' THEN
    IF EXISTS (SELECT 1 FROM public.ride_requests r JOIN public.ride_runs n ON n.id = r.run_id WHERE n.driver_id = p_driver_id AND r.status = 'picked_up') THEN
      RAISE EXCEPTION 'They have riders in the car. Call them first.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.ride_drivers SET ended_at = coalesce(ended_at, now()), on_duty = false WHERE id = p_driver_id;
    PERFORM public.ride_release_driver(p_driver_id);
  ELSE
    RAISE EXCEPTION 'That step doesn''t fit right now. Refresh and try again.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

-- Someone in a car got home, and the driver couldn't say so.
CREATE OR REPLACE FUNCTION public.ride_mark_home(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid := (SELECT r.event_id FROM public.ride_requests r WHERE r.id = p_request_id); v_run uuid;
BEGIN
  PERFORM public.ride_check_officer(v_event);
  PERFORM 1 FROM public.ride_events v WHERE v.event_id = v_event FOR UPDATE;
  UPDATE public.ride_requests SET status = 'dropped_off' WHERE id = p_request_id AND status = 'picked_up' RETURNING run_id INTO v_run;
  PERFORM public.ride_finish_empty_run(v_run);
END;
$$;

-- For the board: cars with a problem, and who signed up to drive but hasn't given their car. Works without the shifts feature.
CREATE OR REPLACE FUNCTION public.ride_crew(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := public.ride_check_officer(p_event_id); v_shift jsonb := '[]';
BEGIN
  IF to_regprocedure('public.event_shift_people(uuid,text)') IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.platform_settings s WHERE s.key = 'feature_flags' AND s.value -> 'shifts' = 'true'::jsonb)
    AND EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_org AND o.settings #> '{platform_modules,shifts}' = 'true'::jsonb) THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(DISTINCT p.full_name), ''[]'') FROM public.event_shift_people($1, ''driver'') s JOIN public.member_profiles p ON p.id = s.member_id AND p.org_id = $2
      WHERE NOT EXISTS (SELECT 1 FROM public.ride_drivers d WHERE d.event_id = $1 AND d.user_id = p.user_id)' INTO v_shift USING p_event_id, v_org;
  END IF;
  RETURN jsonb_build_object('on_shift', v_shift,
    'problems', (SELECT coalesce(jsonb_agg(d.id), '[]') FROM public.ride_drivers d WHERE d.event_id = p_event_id AND d.problem_at IS NOT NULL AND d.ended_at IS NULL));
END;
$$;

-- Which of these events have rides, for a member of their chapter.
CREATE OR REPLACE FUNCTION public.ride_events_on(p_event_ids uuid[])
RETURNS TABLE (event_id uuid, is_open boolean, driving boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT v.event_id, public.ride_is_open(v.event_id), EXISTS (SELECT 1 FROM public.ride_drivers d WHERE d.event_id = v.event_id AND d.user_id = (SELECT auth.uid()) AND d.ended_at IS NULL)
  FROM public.ride_events v JOIN public.org_members m ON m.org_id = v.org_id AND m.user_id = (SELECT auth.uid()) AND public.is_seat_eligible_status(m.status::text)
  WHERE v.event_id = ANY (p_event_ids) AND public.ride_switch_on(v.org_id);
$$;

-- ── For the server's dispatch ────────────────────────────────
CREATE OR REPLACE FUNCTION public.ride_set_back(p_driver_id uuid, p_back_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.ride_drivers SET back_at = p_back_at WHERE id = p_driver_id;
$$;
CREATE OR REPLACE FUNCTION public.ride_set_match_after(p_event_id uuid, p_at timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.ride_events SET match_after = p_at WHERE event_id = p_event_id;
$$;
-- True for one caller when it is time to look at the line again. Open pages ask, so nothing has to run on a clock, and a
-- dispatch that failed is tried again after 20 seconds.
CREATE OR REPLACE FUNCTION public.ride_claim_match(p_event_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.ride_events v SET match_after = now() + interval '20 seconds'
  WHERE v.event_id = p_event_id AND coalesce(v.match_after, now()) <= now() AND public.ride_switch_on(v.org_id)
    AND EXISTS (SELECT 1 FROM public.ride_requests r WHERE r.event_id = v.event_id AND r.status = 'waiting')
    AND EXISTS (SELECT 1 FROM public.ride_drivers d WHERE d.event_id = v.event_id AND d.approved_at IS NOT NULL AND d.confirmed_at IS NOT NULL AND d.on_duty AND d.ended_at IS NULL AND public.ride_may_drive(v.org_id, d.user_id, d.token_hash)
      AND NOT EXISTS (SELECT 1 FROM public.ride_runs n WHERE n.driver_id = d.id AND n.finished_at IS NULL));
  RETURN FOUND;
END;
$$;

-- ── Who may call what ────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ride_release_driver(uuid)', 'ride_driver_sign_up(uuid,text,text,text,integer,boolean)', 'ride_driver_duty(uuid,text,text)', 'ride_set_driver(uuid,text)',
    'ride_mark_home(uuid)', 'ride_crew(uuid)', 'ride_events_on(uuid[])', 'ride_set_back(uuid,timestamptz)', 'ride_set_match_after(uuid,timestamptz)', 'ride_claim_match(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.ride_set_back(uuid, timestamptz), public.ride_set_match_after(uuid, timestamptz), public.ride_claim_match(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.ride_driver_duty(uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ride_driver_sign_up(uuid, text, text, text, integer, boolean), public.ride_events_on(uuid[]),
  public.ride_set_driver(uuid, text), public.ride_mark_home(uuid), public.ride_crew(uuid) TO authenticated;
