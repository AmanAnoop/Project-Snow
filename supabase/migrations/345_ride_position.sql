-- Safe Rides: where the car is now, and last call (#274). Add-only, safe to run twice.
-- Needs 344. Behind the safe_rides switch.

-- Only the latest place, and only during a drive. Nothing keeps where a car has been.
ALTER TABLE public.ride_drivers ADD COLUMN IF NOT EXISTS lat double precision CHECK (lat BETWEEN -90 AND 90);
ALTER TABLE public.ride_drivers ADD COLUMN IF NOT EXISTS lng double precision CHECK (lng BETWEEN -180 AND 180);
ALTER TABLE public.ride_drivers ADD COLUMN IF NOT EXISTS seen_at timestamptz;

CREATE OR REPLACE FUNCTION public.ride_forget_place()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.ride_drivers SET lat = NULL, lng = NULL, seen_at = NULL WHERE id = NEW.driver_id;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ride_runs_forget_place ON public.ride_runs;
CREATE TRIGGER ride_runs_forget_place AFTER UPDATE OF finished_at ON public.ride_runs
  FOR EACH ROW WHEN (NEW.finished_at IS NOT NULL) EXECUTE FUNCTION public.ride_forget_place();

-- The driver's phone says where it is. Ignored when there is no drive going on.
CREATE OR REPLACE FUNCTION public.ride_driver_place(p_event_id uuid, p_token_hash text, p_lat double precision, p_lng double precision)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE d public.ride_drivers := public.ride_driver_for(p_event_id, p_token_hash);
BEGIN
  -- The run is held until this is saved, so a place never lands after the drive has ended.
  PERFORM 1 FROM public.ride_runs n WHERE n.driver_id = d.id AND n.finished_at IS NULL FOR SHARE;
  IF FOUND THEN UPDATE public.ride_drivers SET lat = p_lat, lng = p_lng, seen_at = now() WHERE id = d.id; END IF;
END;
$$;

-- A rider's own car, until they are in it. After that it would show where the others live.
CREATE OR REPLACE FUNCTION public.ride_car_place(p_ride_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('lat', d.lat, 'lng', d.lng, 'seen_at', d.seen_at, 'pickup_lat', v.pickup_lat, 'pickup_lng', v.pickup_lng, 'coming', r.status = 'assigned')
  FROM public.ride_requests r JOIN public.ride_events v ON v.event_id = r.event_id
  JOIN public.ride_runs n ON n.id = r.run_id AND n.finished_at IS NULL JOIN public.ride_drivers d ON d.id = n.driver_id
  WHERE r.token_hash = p_ride_hash AND d.seen_at IS NOT NULL AND public.ride_switch_on(v.org_id)
    AND r.status IN ('assigned', 'arrived');
$$;

-- Officers see every car.
CREATE OR REPLACE FUNCTION public.ride_car_places(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ride_check_officer(p_event_id);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'lat', d.lat, 'lng', d.lng, 'seen_at', d.seen_at) ORDER BY d.created_at, d.id), '[]')
    FROM public.ride_drivers d WHERE d.event_id = p_event_id AND d.seen_at IS NOT NULL);
END;
$$;

-- An officer calls it early, or takes it back. Without this it starts by itself 30 minutes before the event ends.
CREATE OR REPLACE FUNCTION public.ride_last_call(p_event_id uuid, p_on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ride_check_officer(p_event_id);
  UPDATE public.ride_events SET last_call_at = CASE WHEN p_on THEN coalesce(last_call_at, now()) END WHERE event_id = p_event_id;
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ride_forget_place()', 'ride_driver_place(uuid,text,double precision,double precision)', 'ride_car_place(text)', 'ride_last_call(uuid,boolean)', 'ride_car_places(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.ride_driver_place(uuid, text, double precision, double precision) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ride_car_place(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.ride_last_call(uuid, boolean), public.ride_car_places(uuid) TO authenticated;
