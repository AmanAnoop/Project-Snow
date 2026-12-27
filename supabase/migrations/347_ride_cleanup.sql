-- Safe Rides: private details go on time (#276). Add-only, safe to run twice. Needs 345.

-- What stays of a night after 30 days: numbers.
CREATE TABLE IF NOT EXISTS public.ride_totals (
  event_id uuid PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  asked integer NOT NULL,
  home integer NOT NULL,
  cancelled integer NOT NULL,
  no_show integer NOT NULL,
  -- Nobody ever said how these ended, so they are not counted as home.
  unfinished integer NOT NULL,
  drivers integer NOT NULL,
  drives integer NOT NULL,
  average_wait_minutes integer,
  longest_wait_minutes integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ride_totals_org ON public.ride_totals (org_id);
ALTER TABLE public.ride_totals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_totals FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.ride_totals TO authenticated;
DROP POLICY IF EXISTS ride_totals_officers ON public.ride_totals;
CREATE POLICY ride_totals_officers ON public.ride_totals FOR SELECT TO authenticated USING (public.has_permission(org_id, 'manage_rides'));

-- Runs whether or not the feature is on: turning it off never keeps an address longer.
-- Addresses go at drop-off or cancelling already. This takes what is left 23 hours after the event, so a late run is still within a day.
CREATE OR REPLACE FUNCTION public.ride_clean_up()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_addresses integer; v_phones integer; v_nights integer; v_old uuid[];
BEGIN
  -- The night is over. A ride nobody closed ends here as unfinished: without a confirmed drop-off nobody may read that
  -- someone got home. The trigger from 342 takes its address.
  UPDATE public.ride_requests SET status = 'unfinished'
  WHERE status IN ('waiting', 'assigned', 'arrived', 'picked_up') AND public.ride_event_ends(event_id) < now() - interval '23 hours';
  GET DIAGNOSTICS v_addresses = ROW_COUNT;
  UPDATE public.ride_requests SET address = NULL, lat = NULL, lng = NULL
  WHERE num_nonnulls(address, lat, lng) > 0 AND public.ride_event_ends(event_id) < now() - interval '23 hours';
  UPDATE public.ride_runs SET finished_at = now() WHERE finished_at IS NULL AND public.ride_event_ends(event_id) < now() - interval '23 hours';
  UPDATE public.ride_drivers SET on_duty = false, ended_at = coalesce(ended_at, now()), lat = NULL, lng = NULL, seen_at = NULL
  WHERE (ended_at IS NULL OR on_duty OR seen_at IS NOT NULL) AND public.ride_event_ends(event_id) < now() - interval '23 hours';
  UPDATE public.ride_events SET closed_at = coalesce(closed_at, now()), code_hash = NULL, match_after = NULL
  WHERE (closed_at IS NULL OR code_hash IS NOT NULL) AND public.ride_event_ends(event_id) < now() - interval '23 hours';

  -- After 7 days: phones, and why someone went first, which can be about their health.
  UPDATE public.ride_requests SET phone = NULL, front_reason = NULL
  WHERE num_nonnulls(phone, front_reason) > 0 AND public.ride_event_ends(event_id) < now() - interval '7 days';
  GET DIAGNOSTICS v_phones = ROW_COUNT;
  UPDATE public.ride_drivers SET phone = NULL WHERE phone IS NOT NULL AND public.ride_event_ends(event_id) < now() - interval '7 days';
  UPDATE public.ride_events SET officer_phone = NULL WHERE officer_phone IS NOT NULL AND public.ride_event_ends(event_id) < now() - interval '7 days';

  -- After 30 days: totals, and nothing about one person.
  SELECT array_agg(v.event_id) INTO v_old FROM public.ride_events v WHERE public.ride_event_ends(v.event_id) < now() - interval '30 days';
  INSERT INTO public.ride_totals (event_id, org_id, asked, home, cancelled, no_show, unfinished, drivers, drives, average_wait_minutes, longest_wait_minutes)
  SELECT v.event_id, v.org_id, coalesce(sum(r.group_size), 0), coalesce(sum(r.group_size) FILTER (WHERE r.status = 'dropped_off'), 0),
    coalesce(sum(r.group_size) FILTER (WHERE r.status = 'cancelled'), 0), coalesce(sum(r.group_size) FILTER (WHERE r.status = 'no_show'), 0),
    coalesce(sum(r.group_size) FILTER (WHERE r.status = 'unfinished'), 0),
    (SELECT count(*) FROM public.ride_drivers d WHERE d.event_id = v.event_id AND d.approved_at IS NOT NULL), (SELECT count(*) FROM public.ride_runs n WHERE n.event_id = v.event_id),
    round(avg(extract(epoch FROM r.picked_up_at - r.first_requested_at) / 60)), round(max(extract(epoch FROM r.picked_up_at - r.first_requested_at) / 60))
  FROM public.ride_events v LEFT JOIN public.ride_requests r ON r.event_id = v.event_id WHERE v.event_id = ANY (v_old) GROUP BY v.event_id, v.org_id
  ON CONFLICT (event_id) DO NOTHING;
  GET DIAGNOSTICS v_nights = ROW_COUNT;
  DELETE FROM public.ride_requests WHERE event_id = ANY (v_old);
  DELETE FROM public.ride_runs WHERE event_id = ANY (v_old);
  DELETE FROM public.ride_drivers WHERE event_id = ANY (v_old);
  DELETE FROM public.ride_links WHERE event_id = ANY (v_old);
  -- The pickup point, the officer's number, who opened it and when: all of the night but its totals.
  DELETE FROM public.ride_events WHERE event_id = ANY (v_old);
  RETURN jsonb_build_object('closed', v_addresses, 'phones', v_phones, 'nights', v_nights);
END;
$$;
REVOKE ALL ON FUNCTION public.ride_clean_up() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ride_clean_up() TO service_role;
