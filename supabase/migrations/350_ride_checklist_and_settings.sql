-- Safe Rides: the risk checklist ticks itself, and a chapter's own numbers (#277). Add-only, safe to run twice. Needs 348.

-- "Safe rides home arranged" is done when rides are on for the event and an officer approved a driver.
-- What an officer wrote or ticked themselves is never touched: only an empty item is filled in, and only this
-- sentence is taken back. It is taken back only before the event, so the last driver going home never reopens
-- an approval. The approvals and every other rule of the checklist stay as they are (migration 079).
CREATE OR REPLACE FUNCTION public.ride_tick_checklist(p_event_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_note constant text := 'Safe Rides is on for this event, with an approved driver.';
BEGIN
  IF public.ride_is_open(p_event_id) AND EXISTS (
    SELECT 1 FROM public.ride_drivers d JOIN public.ride_events v ON v.event_id = d.event_id
    WHERE d.event_id = p_event_id AND d.approved_at IS NOT NULL AND d.ended_at IS NULL AND public.ride_may_drive(v.org_id, d.user_id, d.token_hash)) THEN
    UPDATE public.risk_checklist_items i SET done = true, proof_note = v_note, completed_by = (SELECT auth.uid()), completed_at = now()
    FROM public.risk_checklists c
    WHERE c.id = i.checklist_id AND c.event_id = p_event_id AND c.template_model AND i.key = 'transportation' AND NOT i.done AND coalesce(btrim(i.proof_note), '') IN ('', v_note);
  ELSE
    UPDATE public.risk_checklist_items i SET done = false, proof_note = NULL, completed_by = NULL, completed_at = NULL
    FROM public.risk_checklists c JOIN public.events e ON e.id = c.event_id
    WHERE c.id = i.checklist_id AND c.event_id = p_event_id AND c.template_model AND i.key = 'transportation' AND i.proof_note = v_note AND e.starts_at > now();
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.ride_checklist_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ride_tick_checklist(NEW.event_id);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ride_drivers_checklist ON public.ride_drivers;
CREATE TRIGGER ride_drivers_checklist AFTER INSERT OR UPDATE OF approved_at, ended_at ON public.ride_drivers FOR EACH ROW EXECUTE FUNCTION public.ride_checklist_changed();
DROP TRIGGER IF EXISTS ride_events_checklist ON public.ride_events;
CREATE TRIGGER ride_events_checklist AFTER INSERT OR UPDATE OF closed_at ON public.ride_events FOR EACH ROW EXECUTE FUNCTION public.ride_checklist_changed();

-- A checklist made after the driver was approved.
CREATE OR REPLACE FUNCTION public.ride_checklist_added()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ride_tick_checklist(c.event_id) FROM public.risk_checklists c WHERE c.id = NEW.checklist_id AND c.event_id IS NOT NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS risk_checklist_items_rides ON public.risk_checklist_items;
CREATE TRIGGER risk_checklist_items_rides AFTER INSERT ON public.risk_checklist_items FOR EACH ROW WHEN (NEW.key = 'transportation' AND NOT NEW.done) EXECUTE FUNCTION public.ride_checklist_added();

-- The feature turned off, the event called off or moved, or a driver off the roster: looked at again by the job that runs every 30 minutes.
CREATE OR REPLACE FUNCTION public.ride_check_checklists()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid; v_count integer := 0;
BEGIN
  FOR v_event IN SELECT v.event_id FROM public.ride_events v JOIN public.events e ON e.id = v.event_id WHERE e.starts_at > now() LOOP
    PERFORM public.ride_tick_checklist(v_event);
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

-- ── A chapter's own numbers ──────────────────────────────────
-- Read by the server for an event. Empty when the chapter changed nothing.
CREATE OR REPLACE FUNCTION public.ride_event_settings(p_event_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT s.options FROM public.ride_events v JOIN public.ride_settings s ON s.org_id = v.org_id WHERE v.event_id = p_event_id), '{}');
$$;

-- Last call as the chapter set it. ride_open() and ride_status() only know the usual 30 minutes, so the server asks here.
CREATE OR REPLACE FUNCTION public.ride_last_call_now(p_event_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT v.last_call_at IS NOT NULL OR now() >= public.ride_event_ends(v.event_id) - interval '1 minute' * coalesce((
    SELECT (s.options ->> 'lastCallBeforeEndMinutes')::numeric FROM public.ride_settings s WHERE s.org_id = v.org_id), 30)::double precision
  FROM public.ride_events v WHERE v.event_id = p_event_id;
$$;

CREATE OR REPLACE FUNCTION public.ride_read_settings(p_org_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.has_permission(p_org_id, 'manage_rides') OR NOT public.ride_switch_on(p_org_id) THEN
    RAISE EXCEPTION 'You can''t change the ride settings here.' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('options', coalesce((SELECT s.options FROM public.ride_settings s WHERE s.org_id = p_org_id), '{}'), 'points', public.has_permission(p_org_id, 'manage_points'));
END;
$$;

-- Changes the numbers it is given and keeps the rest, so two officers changing different ones both get theirs.
CREATE OR REPLACE FUNCTION public.ride_save_settings(p_org_id uuid, p_changes jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  -- The same limits as lib/rides/settings.ts.
  v_limits constant jsonb := '{"maxPasses": [1, 10], "poolSize": [1, 14], "maxExtraMinutesPerRequest": [0, 60], "dispatchLeadMinutes": [0, 15], "soloWaitMinutes": [0, 30], "lastCallTieMinutes": [0, 60],
    "maxDestinationMinutes": [5, 120], "fallbackRoadFactor": [1, 3], "fallbackSpeedMph": [5, 60], "noShowMinutes": [1, 30], "tripMinutes": [5, 120], "longWaitMinutes": [5, 240], "driverPoints": [0, 1000], "lastCallBeforeEndMinutes": [0, 180]}';
  k text; v jsonb; v_saved jsonb;
BEGIN
  PERFORM public.ride_read_settings(p_org_id);
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' THEN RAISE EXCEPTION 'Those settings aren''t valid.' USING ERRCODE = 'P0001'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p_changes) LOOP
    IF v_limits -> k IS NULL OR jsonb_typeof(v) <> 'number' THEN RAISE EXCEPTION 'Those settings aren''t valid.' USING ERRCODE = 'P0001'; END IF;
    IF v::numeric NOT BETWEEN (v_limits -> k -> 0)::numeric AND (v_limits -> k -> 1)::numeric THEN RAISE EXCEPTION 'That number is out of range.' USING ERRCODE = 'P0001'; END IF;
  END LOOP;
  IF p_changes ? 'driverPoints' AND NOT public.has_permission(p_org_id, 'manage_points') THEN
    RAISE EXCEPTION 'Only someone who manages points can change how many a driver gets.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.ride_settings AS s (org_id, options) VALUES (p_org_id, p_changes)
  ON CONFLICT (org_id) DO UPDATE SET options = s.options || excluded.options, updated_at = now() RETURNING s.options INTO v_saved;
  RETURN v_saved;
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ride_tick_checklist(uuid)', 'ride_checklist_changed()', 'ride_checklist_added()', 'ride_check_checklists()', 'ride_event_settings(uuid)', 'ride_last_call_now(uuid)', 'ride_read_settings(uuid)', 'ride_save_settings(uuid,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.ride_check_checklists(), public.ride_event_settings(uuid), public.ride_last_call_now(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.ride_read_settings(uuid), public.ride_save_settings(uuid, jsonb) TO authenticated;
