-- Safe Rides: points for driving, and what an event's page and checklist need to know (#277). Add-only, safe to run twice. Needs 347.

-- Each time a driver was on duty, from when to when. So who covered the end of the event is written down as it happens,
-- and going off or coming on afterwards changes nothing. Goes with the driver after 30 days (347).
CREATE TABLE IF NOT EXISTS public.ride_duty (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.ride_drivers(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ride_duty_one_open ON public.ride_duty(driver_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ride_duty_driver ON public.ride_duty(driver_id);
ALTER TABLE public.ride_duty ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_duty FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.ride_duty IS 'Safe Rides. Written only by a trigger on ride_drivers.';

CREATE OR REPLACE FUNCTION public.ride_note_duty()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.on_duty THEN
    INSERT INTO public.ride_duty (driver_id) VALUES (NEW.id) ON CONFLICT (driver_id) WHERE ended_at IS NULL DO NOTHING;
  ELSE
    UPDATE public.ride_duty SET ended_at = now() WHERE driver_id = NEW.id AND ended_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ride_drivers_duty ON public.ride_drivers;
CREATE TRIGGER ride_drivers_duty AFTER INSERT OR UPDATE OF on_duty ON public.ride_drivers FOR EACH ROW EXECUTE FUNCTION public.ride_note_duty();

-- From two hours after the event, every member who was on duty at the moment it ended, or took someone home with a
-- confirmed drop-off, gets the chapter's points once. Points, never money. An outside driver has no account to give them to.
-- The event isn't set on the entry: check-in points look for one entry for each event, and would then skip this member.
CREATE OR REPLACE FUNCTION public.ride_award_points()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  INSERT INTO public.member_point_entries (org_id, member_id, points, reason, category, entry_type, source_key)
  SELECT v.org_id, p.id, s.points, 'Drove for Safe Rides: ' || e.title, 'Safe Rides', 'earned', 'ride_drive:' || v.event_id
  FROM public.ride_drivers d JOIN public.ride_events v ON v.event_id = d.event_id JOIN public.events e ON e.id = v.event_id
  JOIN public.member_profiles p ON p.org_id = v.org_id AND p.user_id = d.user_id
  -- A saved number out of range counts as the usual one, as in lib/rides/settings.ts.
  CROSS JOIN LATERAL (SELECT coalesce((SELECT CASE WHEN jsonb_typeof(o.options -> 'driverPoints') = 'number' AND (o.options ->> 'driverPoints')::numeric BETWEEN 0 AND 1000
    THEN round((o.options ->> 'driverPoints')::numeric)::integer END FROM public.ride_settings o WHERE o.org_id = v.org_id), 10) AS points) s
  WHERE d.approved_at IS NOT NULL AND s.points > 0 AND public.ride_switch_on(v.org_id)
    AND public.ride_event_ends(v.event_id) BETWEEN now() - interval '7 days' AND now() - interval '2 hours'
    AND (EXISTS (
      SELECT 1 FROM public.ride_duty u WHERE u.driver_id = d.id AND u.started_at <= public.ride_event_ends(v.event_id) AND coalesce(u.ended_at, 'infinity') >= public.ride_event_ends(v.event_id))
      OR EXISTS (
      SELECT 1 FROM public.ride_runs n JOIN public.ride_requests r ON r.run_id = n.id AND r.status = 'dropped_off' WHERE n.driver_id = d.id))
  ON CONFLICT (org_id, member_id, source_key) WHERE source_key IS NOT NULL DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- For the event page and the risk checklist: rides are arranged when they are on and an officer approved a driver.
CREATE OR REPLACE FUNCTION public.ride_summary(p_event_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('on', public.ride_is_open(e.id), 'drivers', d.n, 'arranged', public.ride_is_open(e.id) AND d.n > 0, 'manage', public.has_permission(e.org_id, 'manage_rides'))
  FROM public.events e JOIN public.org_members m ON m.org_id = e.org_id AND m.user_id = (SELECT auth.uid()) AND public.is_seat_eligible_status(m.status::text)
  CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.ride_drivers x WHERE x.event_id = e.id AND x.approved_at IS NOT NULL AND x.ended_at IS NULL AND public.ride_may_drive(e.org_id, x.user_id, x.token_hash)) d
  WHERE e.id = p_event_id AND public.ride_switch_on(e.org_id);
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ride_note_duty()', 'ride_award_points()', 'ride_summary(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.ride_award_points() TO service_role;
GRANT EXECUTE ON FUNCTION public.ride_summary(uuid) TO authenticated;
