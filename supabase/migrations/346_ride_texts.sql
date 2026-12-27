-- Safe Rides: texts about someone's own ride, a group's totals, and outside drivers (#275). Add-only, safe to run twice.
-- Needs 345. Behind the safe_rides switch.

-- What this rider was last texted about, so each thing is said once.
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS texted text;

-- Everyone in this event who should hear something about their own ride now. Each is given out once, whoever asks.
CREATE OR REPLACE FUNCTION public.ride_take_texts(p_event_id uuid)
RETURNS TABLE (phone text, status text, rider_name text, for_someone_else boolean, driver_name text, car text, org_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH taken AS (
    UPDATE public.ride_requests r SET texted = r.status || ' ' || r.run_id
    WHERE r.event_id = p_event_id AND r.phone IS NOT NULL AND r.status IN ('assigned', 'arrived', 'no_show') AND r.run_id IS NOT NULL
      AND r.texted IS DISTINCT FROM r.status || ' ' || r.run_id
      AND EXISTS (SELECT 1 FROM public.ride_events v WHERE v.event_id = r.event_id AND public.ride_switch_on(v.org_id))
    RETURNING r.phone, r.status, r.rider_name, r.for_someone_else, r.run_id, r.event_id)
  SELECT t.phone, t.status, t.rider_name, t.for_someone_else, d.first_name, d.car, o.name
  FROM taken t JOIN public.ride_runs n ON n.id = t.run_id JOIN public.ride_drivers d ON d.id = n.driver_id
  JOIN public.ride_events v ON v.event_id = t.event_id JOIN public.organizations o ON o.id = v.org_id;
$$;

-- A group contact's page: how many, and never who, where or which car.
CREATE OR REPLACE FUNCTION public.ride_group_totals(p_link_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('label', c.label, 'event_title', e.title, 'officer_phone', v.officer_phone,
    'waiting', coalesce(sum(r.group_size) FILTER (WHERE r.status IN ('waiting', 'no_show')), 0),
    'on_the_way', coalesce(sum(r.group_size) FILTER (WHERE r.status IN ('assigned', 'arrived', 'picked_up')), 0),
    'home', coalesce(sum(r.group_size) FILTER (WHERE r.status = 'dropped_off'), 0))
  FROM public.ride_links l JOIN public.ride_links c ON c.id = l.counts_link_id JOIN public.ride_events v ON v.event_id = l.event_id JOIN public.events e ON e.id = l.event_id
  LEFT JOIN public.ride_requests r ON r.link_id = c.id
  WHERE l.token_hash = p_link_hash AND l.kind = 'group' AND l.revoked_at IS NULL AND public.ride_switch_on(v.org_id)
    AND now() < public.ride_event_ends(l.event_id) + interval '24 hours'
  GROUP BY c.label, e.title, v.officer_phone;
$$;

-- Someone from another group offers to drive, from a link an officer made. An officer still approves them.
CREATE OR REPLACE FUNCTION public.ride_driver_join(p_link_hash text, p_token_hash text, p_first_name text, p_phone text, p_car text, p_seats integer, p_confirmed boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.ride_links; d public.ride_drivers; v_id uuid;
BEGIN
  SELECT * INTO l FROM public.ride_links k WHERE k.token_hash = p_link_hash AND k.kind = 'driver' AND k.revoked_at IS NULL;
  IF l.id IS NULL OR p_token_hash IS NULL OR NOT public.ride_is_open(l.event_id) THEN
    RAISE EXCEPTION 'This driver link isn''t open. Ask the officer for a new one.' USING ERRCODE = 'P0001';
  END IF;
  IF p_confirmed IS NOT TRUE THEN
    RAISE EXCEPTION 'Confirm that you are sober, licensed and insured.' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM public.ride_events v WHERE v.event_id = l.event_id FOR UPDATE;
  SELECT * INTO d FROM public.ride_drivers x WHERE x.token_hash = p_token_hash;
  IF d.id IS NOT NULL THEN
    IF d.event_id <> l.event_id OR d.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'You aren''t driving for this event.' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.ride_runs n WHERE n.driver_id = d.id AND n.finished_at IS NULL) THEN
      RAISE EXCEPTION 'Finish this drive first.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.ride_drivers SET first_name = btrim(p_first_name), phone = p_phone, car = btrim(p_car), seats = p_seats, confirmed_at = now() WHERE id = d.id;
    RETURN d.id;
  END IF;
  -- A link that got around can't fill the officer's screen.
  IF (SELECT count(*) FROM public.ride_drivers x WHERE x.link_id = l.id AND x.approved_at IS NULL AND x.ended_at IS NULL) >= 20 THEN
    RAISE EXCEPTION 'Many drivers are waiting for an officer already. Call the officer.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.ride_drivers (event_id, token_hash, link_id, first_name, phone, car, seats, confirmed_at)
  VALUES (l.event_id, p_token_hash, l.id, btrim(p_first_name), p_phone, btrim(p_car), p_seats, now()) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ride_take_texts(uuid)', 'ride_group_totals(text)', 'ride_driver_join(text,text,text,text,text,integer,boolean)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated, service_role', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
