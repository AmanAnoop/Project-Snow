-- 342: Safe Rides, the private storage and the functions that open it.
--
-- Nobody reads or writes these tables directly, signed in or not. Each person
-- gets one function that answers only what they need:
--   rider     ride_open, ride_request, ride_status, ride_cancel, ride_rejoin
--   driver    ride_driver_view, ride_driver_step
--   officer   ride_open_event, ride_board, ride_move_to_front, ride_end_request
--   server    ride_dispatch_input, ride_reserve_run
--
-- An address is given to one driver, for the stop they are driving to now, and
-- is removed at drop-off or cancellation. Officers never see one. Links, codes
-- and phones' tokens are kept only as keyed hashes made by the server.
--
-- ride_reserve_run is the one place that gives out seats. It locks the event's
-- rides, so two cars never get the same rider and no car goes over its seats.
--
-- Asking for a ride never looks at dues, standing, a guest list, a block or a
-- suspension. Everything needs the safe_rides switch, for the platform and the
-- chapter. Additive, safe to run twice.

INSERT INTO public.permissions (key, label, sensitive, delegable) VALUES
  ('manage_rides', 'Run Safe Rides for an event', true, true)
ON CONFLICT (key) DO UPDATE
  SET label = excluded.label, sensitive = excluded.sensitive, delegable = excluded.delegable;
INSERT INTO public.role_permissions (role, permission)
SELECT role, unnest(grants)
FROM (VALUES
  ('owner', ARRAY['manage_rides']::text[]),
  ('president', ARRAY['manage_rides']::text[]),
  ('vice_president', ARRAY['manage_rides']::text[]),
  ('social_chair', ARRAY['manage_rides']::text[]),
  ('risk_manager', ARRAY['manage_rides']::text[]),
  ('captain', ARRAY['manage_rides']::text[]),
  ('safety_officer', ARRAY['manage_rides']::text[])
) AS mapping(role, grants)
ON CONFLICT DO NOTHING;

-- ── Tables ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ride_settings (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  options jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(options) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ride_events (
  event_id uuid PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  pickup_address text NOT NULL CHECK (char_length(btrim(pickup_address)) BETWEEN 1 AND 300),
  pickup_lat double precision NOT NULL CHECK (pickup_lat BETWEEN -90 AND 90),
  pickup_lng double precision NOT NULL CHECK (pickup_lng BETWEEN -180 AND 180),
  officer_phone text CHECK (officer_phone ~ '^\+[1-9][0-9]{7,14}$'),
  code_hash text UNIQUE,
  code_version integer NOT NULL DEFAULT 1,
  last_call_at timestamptz,
  closed_at timestamptz,
  -- When a car that is waiting for a fuller load should be looked at again.
  match_after timestamptz,
  opened_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ride_events_org ON public.ride_events(org_id);
CREATE INDEX IF NOT EXISTS idx_ride_events_opened_by ON public.ride_events(opened_by);

CREATE TABLE IF NOT EXISTS public.ride_links (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES public.ride_events(event_id) ON DELETE CASCADE,
  -- rider: asks for rides. group: a group contact's page with totals only. driver: an outside driver signs up.
  kind text NOT NULL CHECK (kind IN ('rider', 'group', 'driver')),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 80),
  -- A group page counts the riders of this link.
  counts_link_id uuid REFERENCES public.ride_links(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  rider_limit integer CHECK (rider_limit BETWEEN 1 AND 1000),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK ((kind = 'group') = (counts_link_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_ride_links_event ON public.ride_links(event_id);
CREATE INDEX IF NOT EXISTS idx_ride_links_counts ON public.ride_links(counts_link_id);
CREATE INDEX IF NOT EXISTS idx_ride_links_created_by ON public.ride_links(created_by);

CREATE TABLE IF NOT EXISTS public.ride_drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.ride_events(event_id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- An outside driver has no account and comes back with their phone's token.
  token_hash text UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  link_id uuid REFERENCES public.ride_links(id) ON DELETE SET NULL,
  first_name text NOT NULL CHECK (char_length(btrim(first_name)) BETWEEN 1 AND 80),
  phone text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  car text NOT NULL CHECK (char_length(btrim(car)) BETWEEN 1 AND 120),
  seats smallint NOT NULL CHECK (seats BETWEEN 1 AND 12),
  -- When they said they are sober, licensed and insured. No numbers are ever kept.
  confirmed_at timestamptz,
  approved_at timestamptz,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Taking riders now. Off for a break.
  on_duty boolean NOT NULL DEFAULT false,
  -- When the car is expected back at the pickup point.
  back_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, id),
  UNIQUE (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_ride_drivers_user ON public.ride_drivers(user_id);
CREATE INDEX IF NOT EXISTS idx_ride_drivers_approved_by ON public.ride_drivers(approved_by);
CREATE INDEX IF NOT EXISTS idx_ride_drivers_link ON public.ride_drivers(link_id);

CREATE TABLE IF NOT EXISTS public.ride_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.ride_events(event_id) ON DELETE CASCADE,
  driver_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (event_id, id),
  FOREIGN KEY (event_id, driver_id) REFERENCES public.ride_drivers(event_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ride_runs_one_open ON public.ride_runs(driver_id) WHERE finished_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_ride_runs_driver ON public.ride_runs(event_id, driver_id);

CREATE TABLE IF NOT EXISTS public.ride_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.ride_events(event_id) ON DELETE CASCADE,
  link_id uuid REFERENCES public.ride_links(id) ON DELETE SET NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  token_hash text UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  rider_name text CHECK (char_length(btrim(rider_name)) BETWEEN 1 AND 80),
  phone text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  -- Asked by a friend or a door helper, whose phone it is.
  for_someone_else boolean NOT NULL DEFAULT false,
  group_size smallint NOT NULL DEFAULT 1 CHECK (group_size BETWEEN 1 AND 12),
  address text CHECK (char_length(address) <= 300),
  lat double precision CHECK (lat BETWEEN -90 AND 90),
  lng double precision CHECK (lng BETWEEN -180 AND 180),
  -- unfinished: the night ended and nobody ever said how this ride did. It never counts as home.
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'assigned', 'arrived', 'picked_up', 'dropped_off', 'cancelled', 'no_show', 'unfinished')),
  times_passed smallint NOT NULL DEFAULT 0 CHECK (times_passed >= 0),
  front_at timestamptz,
  front_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  front_reason text CHECK (char_length(front_reason) <= 200),
  run_id uuid,
  drop_order smallint CHECK (drop_order > 0),
  requested_at timestamptz NOT NULL DEFAULT now(),
  first_requested_at timestamptz NOT NULL DEFAULT now(),
  assigned_at timestamptz,
  arrived_at timestamptz,
  picked_up_at timestamptz,
  ended_at timestamptz,
  FOREIGN KEY (event_id, run_id) REFERENCES public.ride_runs(event_id, id),
  -- With the map down a typed address has no point yet, and still gets a ride.
  CHECK (num_nonnulls(lat, lng) IN (0, 2) AND (lat IS NULL OR address IS NOT NULL)),
  CHECK (status IN ('waiting', 'cancelled', 'no_show', 'unfinished') OR (run_id IS NOT NULL AND drop_order IS NOT NULL)),
  CHECK (status <> 'waiting' OR (run_id IS NULL AND address IS NOT NULL)),
  UNIQUE (run_id, drop_order)
);
CREATE INDEX IF NOT EXISTS idx_ride_requests_event ON public.ride_requests(event_id, status, requested_at);
CREATE INDEX IF NOT EXISTS idx_ride_requests_run ON public.ride_requests(event_id, run_id);
CREATE INDEX IF NOT EXISTS idx_ride_requests_link ON public.ride_requests(link_id);
CREATE INDEX IF NOT EXISTS idx_ride_requests_user ON public.ride_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_ride_requests_front_by ON public.ride_requests(front_by);
-- One open ride for each phone in an event, also when a helper asked with it. Someone without a phone of their own is
-- asked for without a number, so a helper is never held to one.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ride_requests_open_phone ON public.ride_requests(event_id, phone)
  WHERE phone IS NOT NULL AND status IN ('waiting', 'assigned', 'arrived', 'picked_up');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ride_settings', 'ride_events', 'ride_links', 'ride_drivers', 'ride_runs', 'ride_requests'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role', t);
    EXECUTE format('COMMENT ON TABLE public.%I IS %L', t, 'Safe Rides. Read and written only through the ride_ functions.');
  END LOOP;
END $$;

-- The address goes with the ride's end, whatever ended it. A no-show keeps it, to rejoin with one tap.
CREATE OR REPLACE FUNCTION public.ride_requests_forget_address()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('dropped_off', 'cancelled', 'unfinished') THEN
    NEW.address := NULL; NEW.lat := NULL; NEW.lng := NULL;
    NEW.ended_at := coalesce(NEW.ended_at, now());
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ride_requests_forget_address ON public.ride_requests;
CREATE TRIGGER ride_requests_forget_address BEFORE INSERT OR UPDATE ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.ride_requests_forget_address();

-- ── Shared pieces, called only by the functions below ────────
CREATE OR REPLACE FUNCTION public.ride_switch_on(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_settings s WHERE s.key = 'feature_flags' AND s.value -> 'safe_rides' = 'true'::jsonb)
    AND EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org_id AND o.settings #> '{platform_modules,safe_rides}' = 'true'::jsonb);
$$;

-- Whether this driver can still open their drive. A member can while they are on the roster, an outside driver while their
-- phone's key is there. A deleted account leaves neither, so that car gets nobody. Asked again each time a car is chosen,
-- because this can change during the night. This is about driving only: who may ride is never looked at.
CREATE OR REPLACE FUNCTION public.ride_may_drive(p_org_id uuid, p_user_id uuid, p_token_hash text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN p_user_id IS NOT NULL THEN EXISTS (SELECT 1 FROM public.org_members m WHERE m.org_id = p_org_id AND m.user_id = p_user_id AND public.is_seat_eligible_status(m.status::text))
    ELSE p_token_hash IS NOT NULL END;
$$;

-- How many wrong codes came from one place in this window (counted by take_rate_limit, 321). Looking adds none.
CREATE OR REPLACE FUNCTION public.ride_wrong_codes(p_key text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT r.hits FROM public.rate_limits r WHERE r.key = p_key AND r.resets_at > clock_timestamp()), 0);
$$;

CREATE OR REPLACE FUNCTION public.ride_event_ends(p_event_id uuid)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(e.ends_at, e.starts_at + interval '5 hours') FROM public.events e WHERE e.id = p_event_id;
$$;

-- Asking stays open until two hours after the event. People already in line are still driven home after that.
CREATE OR REPLACE FUNCTION public.ride_is_open(p_event_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.ride_events r JOIN public.events e ON e.id = r.event_id
    WHERE r.event_id = p_event_id AND r.closed_at IS NULL AND e.status IS DISTINCT FROM 'cancelled'
      AND now() < public.ride_event_ends(p_event_id) + interval '2 hours' AND public.ride_switch_on(r.org_id));
$$;

CREATE OR REPLACE FUNCTION public.ride_finish_empty_run(p_run_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.ride_runs SET finished_at = now()
  WHERE id = p_run_id AND finished_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.ride_requests r WHERE r.run_id = p_run_id AND r.status IN ('assigned', 'arrived', 'picked_up'));
$$;

-- ── Riders ───────────────────────────────────────────────────
-- What a link, a code or a member's event opens. Opening changes nothing.
CREATE OR REPLACE FUNCTION public.ride_open(p_link_hash text, p_code_hash text, p_event_id uuid, p_user_id uuid)
RETURNS TABLE (event_id uuid, link_id uuid, org_id uuid, event_title text, pickup_address text, pickup_lat double precision, pickup_lng double precision, officer_phone text, last_call boolean, most_seats integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH found AS (
    SELECT l.event_id, l.id AS link_id FROM public.ride_links l WHERE l.token_hash = p_link_hash AND l.kind = 'rider' AND l.revoked_at IS NULL
    UNION ALL
    SELECT r.event_id, NULL FROM public.ride_events r WHERE r.code_hash = p_code_hash
    UNION ALL
    -- Everyone in the chapter, suspended or not. A ride home is never a privilege.
    SELECT r.event_id, NULL FROM public.ride_events r JOIN public.org_members m ON m.org_id = r.org_id
    WHERE r.event_id = p_event_id AND m.user_id = p_user_id AND m.status <> 'removed')
  SELECT f.event_id, f.link_id, r.org_id, e.title, r.pickup_address, r.pickup_lat, r.pickup_lng, r.officer_phone,
    r.last_call_at IS NOT NULL OR now() >= public.ride_event_ends(r.event_id) - interval '30 minutes',
    (SELECT max(d.seats)::integer FROM public.ride_drivers d WHERE d.event_id = r.event_id AND d.approved_at IS NOT NULL AND d.ended_at IS NULL AND public.ride_may_drive(r.org_id, d.user_id, d.token_hash))
  FROM found f JOIN public.ride_events r ON r.event_id = f.event_id JOIN public.events e ON e.id = r.event_id
  WHERE public.ride_is_open(f.event_id) LIMIT 1;
$$;

-- The phone makes its own token, so asking again after a lost answer finds the same ride.
-- The ride this phone's key already asked for, when it is the same in every detail. With other details it is refused with
-- its own code, so nobody is told that a new address was taken when the first one was.
CREATE OR REPLACE FUNCTION public.ride_same_request(p_event_id uuid, p_token_hash text, p_name text, p_phone text, p_for_someone_else boolean, p_group_size integer, p_address text, p_lat double precision, p_lng double precision)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.ride_requests;
BEGIN
  SELECT * INTO r FROM public.ride_requests q WHERE q.token_hash = p_token_hash;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  -- One that is over only tells how it ended.
  IF r.status IN ('waiting', 'assigned', 'arrived', 'picked_up', 'no_show') AND (r.event_id, r.rider_name, r.phone, r.for_someone_else, r.group_size::integer, r.address, r.lat, r.lng)
    IS DISTINCT FROM (p_event_id, btrim(p_name), p_phone, coalesce(p_for_someone_else, false), p_group_size, btrim(p_address), p_lat, p_lng) THEN
    RAISE EXCEPTION 'You already asked for a ride. Keep it, or cancel it to change it.' USING ERRCODE = 'RD409';
  END IF;
  RETURN r.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ride_request(p_event_id uuid, p_link_id uuid, p_user_id uuid, p_token_hash text, p_name text, p_phone text,
  p_for_someone_else boolean, p_group_size integer, p_address text, p_lat double precision, p_lng double precision)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_limit integer;
BEGIN
  v_id := public.ride_same_request(p_event_id, p_token_hash, p_name, p_phone, p_for_someone_else, p_group_size, p_address, p_lat, p_lng);
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  IF p_phone IS NULL AND NOT coalesce(p_for_someone_else, false) THEN
    RAISE EXCEPTION 'Enter a phone number, so we can reach you.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT public.ride_is_open(p_event_id) THEN
    RAISE EXCEPTION 'Rides are closed for this event. Call the officer or use another way home.' USING ERRCODE = 'P0001';
  END IF;
  IF p_link_id IS NOT NULL THEN
    SELECT l.rider_limit INTO v_limit FROM public.ride_links l WHERE l.id = p_link_id AND l.event_id = p_event_id AND l.revoked_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'This link was turned off. Ask at the door for the code.' USING ERRCODE = 'P0001'; END IF;
    IF v_limit < p_group_size + (SELECT coalesce(sum(r.group_size), 0) FROM public.ride_requests r WHERE r.link_id = p_link_id AND r.status <> 'cancelled') THEN
      RAISE EXCEPTION 'This link has reached its limit. Ask at the door for the code, and you can still get a ride.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  INSERT INTO public.ride_requests (event_id, link_id, user_id, token_hash, rider_name, phone, for_someone_else, group_size, address, lat, lng)
  VALUES (p_event_id, p_link_id, p_user_id, p_token_hash, btrim(p_name), p_phone, coalesce(p_for_someone_else, false), p_group_size, btrim(p_address), p_lat, p_lng)
  RETURNING id INTO v_id;
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  -- The same request twice at once, or another open ride for this number. Nothing about that ride is said.
  v_id := public.ride_same_request(p_event_id, p_token_hash, p_name, p_phone, p_for_someone_else, p_group_size, p_address, p_lat, p_lng);
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  RAISE EXCEPTION '%', CASE WHEN p_for_someone_else THEN 'There is already a ride open for this number. If they have no phone of their own, leave the number empty.'
    ELSE 'There is already a ride open for this number. Open it on the phone that asked, or ask an officer.' END USING ERRCODE = 'P0001';
END;
$$;

-- One rider's own ride. The driver shows only while it is theirs. The line is for the server, to work out the wait.
CREATE OR REPLACE FUNCTION public.ride_status(p_token_hash text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'request_id', r.id, 'event_id', r.event_id, 'org_id', v.org_id, 'event_title', e.title, 'status', r.status, 'name', r.rider_name, 'group_size', r.group_size, 'address', r.address,
    'requested_at', r.requested_at, 'arrived_at', r.arrived_at, 'pickup_address', v.pickup_address, 'officer_phone', v.officer_phone,
    'last_call', v.last_call_at IS NOT NULL OR now() >= public.ride_event_ends(v.event_id) - interval '30 minutes',
    'driver', CASE WHEN r.status IN ('assigned', 'arrived', 'picked_up') THEN jsonb_build_object('name', d.first_name, 'car', d.car, 'phone', d.phone, 'back_at', d.back_at) END,
    'stops_before', CASE WHEN r.status IN ('assigned', 'arrived', 'picked_up') THEN (
      SELECT count(*) FROM public.ride_requests o WHERE o.run_id = r.run_id AND o.drop_order < r.drop_order AND o.status IN ('assigned', 'arrived', 'picked_up')) END,
    'line', CASE WHEN r.status = 'waiting' THEN jsonb_build_object(
      'riders_ahead', (SELECT coalesce(sum(o.group_size), 0) FROM public.ride_requests o WHERE o.event_id = r.event_id AND o.status = 'waiting'
        AND (o.front_at IS NULL, o.requested_at, o.id) < (r.front_at IS NULL, r.requested_at, r.id)),
      'cars', (SELECT coalesce(jsonb_agg(jsonb_build_object('seats', c.seats, 'back_at', c.back_at)), '[]') FROM public.ride_drivers c
        WHERE c.event_id = r.event_id AND c.approved_at IS NOT NULL AND c.confirmed_at IS NOT NULL AND c.on_duty AND c.ended_at IS NULL AND public.ride_may_drive(v.org_id, c.user_id, c.token_hash))) END)
  FROM public.ride_requests r JOIN public.ride_events v ON v.event_id = r.event_id JOIN public.events e ON e.id = r.event_id
  LEFT JOIN public.ride_runs n ON n.id = r.run_id LEFT JOIN public.ride_drivers d ON d.id = n.driver_id
  WHERE r.token_hash = p_token_hash AND public.ride_switch_on(v.org_id);
$$;

CREATE OR REPLACE FUNCTION public.ride_cancel(p_token_hash text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.ride_requests;
BEGIN
  PERFORM 1 FROM public.ride_events v WHERE v.event_id = (SELECT q.event_id FROM public.ride_requests q WHERE q.token_hash = p_token_hash) FOR UPDATE;
  SELECT * INTO r FROM public.ride_requests WHERE token_hash = p_token_hash FOR UPDATE;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  IF r.status = 'picked_up' THEN
    RAISE EXCEPTION 'You are already in the car. Tell your driver.' USING ERRCODE = 'P0001';
  END IF;
  IF r.status IN ('waiting', 'assigned', 'arrived', 'no_show') THEN
    UPDATE public.ride_requests SET status = 'cancelled' WHERE id = r.id;
    PERFORM public.ride_finish_empty_run(r.run_id);
    RETURN 'cancelled';
  END IF;
  RETURN r.status;
END;
$$;

-- After missing a car: back in line, with the same address.
CREATE OR REPLACE FUNCTION public.ride_rejoin(p_token_hash text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_status text;
BEGIN
  UPDATE public.ride_requests SET status = 'waiting', run_id = NULL, drop_order = NULL, requested_at = now(), assigned_at = NULL, arrived_at = NULL, ended_at = NULL
  WHERE token_hash = p_token_hash AND status = 'no_show' AND address IS NOT NULL RETURNING status INTO v_status;
  IF v_status IS NULL THEN SELECT status INTO v_status FROM public.ride_requests WHERE token_hash = p_token_hash; END IF;
  RETURN v_status;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'There is already a ride open for this number. Open it on the phone that asked, or ask an officer.' USING ERRCODE = 'P0001';
END;
$$;

-- ── Seats ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ride_dispatch_input(p_event_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'pickup', jsonb_build_object('lat', v.pickup_lat, 'lng', v.pickup_lng), 'last_call_at', v.last_call_at, 'ends_at', public.ride_event_ends(v.event_id),
    'settings', coalesce((SELECT s.options FROM public.ride_settings s WHERE s.org_id = v.org_id), '{}'),
    'waiting', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'lat', r.lat, 'lng', r.lng, 'group_size', r.group_size, 'requested_at', r.requested_at,
        'times_passed', r.times_passed, 'front', r.front_at IS NOT NULL) ORDER BY r.requested_at, r.id), '[]')
      FROM public.ride_requests r WHERE r.event_id = v.event_id AND r.status = 'waiting'),
    'cars', (SELECT coalesce(jsonb_agg(jsonb_build_object('driver_id', d.id, 'seats', d.seats, 'back_at', d.back_at) ORDER BY d.back_at NULLS FIRST, d.id), '[]')
      FROM public.ride_drivers d WHERE d.event_id = v.event_id AND d.approved_at IS NOT NULL AND d.confirmed_at IS NOT NULL AND d.on_duty AND d.ended_at IS NULL AND public.ride_may_drive(v.org_id, d.user_id, d.token_hash)
        AND NOT EXISTS (SELECT 1 FROM public.ride_runs n WHERE n.driver_id = d.id AND n.finished_at IS NULL)))
  FROM public.ride_events v WHERE v.event_id = p_event_id AND public.ride_switch_on(v.org_id);
$$;

-- Null when the car or a rider was taken meanwhile: look again and choose again.
CREATE OR REPLACE FUNCTION public.ride_reserve_run(p_event_id uuid, p_driver_id uuid, p_requests uuid[], p_passed uuid[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_org uuid;
  v_seats integer;
  v_count integer;
  v_riders integer;
  v_run uuid;
BEGIN
  -- Everyone choosing for this event takes turns here.
  SELECT v.org_id INTO v_org FROM public.ride_events v WHERE v.event_id = p_event_id FOR UPDATE;
  IF v_org IS NULL OR NOT public.ride_switch_on(v_org) OR coalesce(cardinality(p_requests), 0) = 0 THEN RETURN NULL; END IF;
  SELECT d.seats INTO v_seats FROM public.ride_drivers d
  WHERE d.id = p_driver_id AND d.event_id = p_event_id AND d.approved_at IS NOT NULL AND d.confirmed_at IS NOT NULL AND d.on_duty AND d.ended_at IS NULL AND public.ride_may_drive(v_org, d.user_id, d.token_hash)
    AND NOT EXISTS (SELECT 1 FROM public.ride_runs n WHERE n.driver_id = d.id AND n.finished_at IS NULL)
  FOR UPDATE;
  IF v_seats IS NULL THEN RETURN NULL; END IF;
  SELECT count(*), sum(w.group_size) INTO v_count, v_riders FROM (
    SELECT r.group_size FROM public.ride_requests r WHERE r.event_id = p_event_id AND r.id = ANY (p_requests) AND r.status = 'waiting' FOR UPDATE) w;
  IF v_count <> cardinality(p_requests) OR v_riders > v_seats THEN RETURN NULL; END IF;

  INSERT INTO public.ride_runs (event_id, driver_id) VALUES (p_event_id, p_driver_id) RETURNING id INTO v_run;
  UPDATE public.ride_requests r SET status = 'assigned', run_id = v_run, drop_order = p.n, assigned_at = now()
  FROM unnest(p_requests) WITH ORDINALITY AS p(id, n) WHERE r.id = p.id;
  UPDATE public.ride_requests SET times_passed = least(times_passed + 1, 1000) WHERE event_id = p_event_id AND id = ANY (p_passed) AND status = 'waiting';
  UPDATE public.ride_events SET match_after = NULL WHERE event_id = p_event_id;
  RETURN v_run;
END;
$$;

-- ── Drivers ──────────────────────────────────────────────────
-- The driver asking: by their phone's token, or signed in.
CREATE OR REPLACE FUNCTION public.ride_driver_for(p_event_id uuid, p_token_hash text)
RETURNS public.ride_drivers LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.* FROM public.ride_drivers d JOIN public.ride_events v ON v.event_id = d.event_id
  WHERE CASE WHEN p_token_hash IS NOT NULL THEN d.token_hash = p_token_hash
      ELSE d.event_id = p_event_id AND d.user_id = (SELECT auth.uid())
        AND public.ride_may_drive(v.org_id, d.user_id, d.token_hash) END
    AND public.ride_switch_on(v.org_id);
$$;

-- One stop at a time. Names at the pickup point, and an address only for the stop being driven to.
CREATE OR REPLACE FUNCTION public.ride_driver_view(p_event_id uuid, p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  d public.ride_drivers := public.ride_driver_for(p_event_id, p_token_hash);
  v public.ride_events;
  v_run uuid;
  v_base jsonb;
  v_stop jsonb;
BEGIN
  IF d.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v FROM public.ride_events WHERE event_id = d.event_id;
  v_base := jsonb_build_object('event_id', d.event_id, 'driver_id', d.id, 'first_name', d.first_name, 'car', d.car, 'seats', d.seats, 'phone', d.phone, 'on_duty', d.on_duty,
    'confirmed', d.confirmed_at IS NOT NULL, 'approved', d.approved_at IS NOT NULL, 'ended', d.ended_at IS NOT NULL, 'officer_phone', v.officer_phone,
    'event_title', (SELECT e.title FROM public.events e WHERE e.id = d.event_id));
  IF d.approved_at IS NULL OR d.confirmed_at IS NULL OR d.ended_at IS NOT NULL THEN RETURN v_base || '{"stage": "not_ready"}'; END IF;
  SELECT n.id INTO v_run FROM public.ride_runs n WHERE n.driver_id = d.id AND n.finished_at IS NULL;
  IF v_run IS NULL THEN RETURN v_base || '{"stage": "waiting"}'; END IF;

  IF EXISTS (SELECT 1 FROM public.ride_requests r WHERE r.run_id = v_run AND r.status IN ('assigned', 'arrived')) THEN
    RETURN v_base || jsonb_build_object('stage', CASE WHEN EXISTS (SELECT 1 FROM public.ride_requests r WHERE r.run_id = v_run AND r.status = 'assigned') THEN 'to_pickup' ELSE 'boarding' END,
      'pickup', jsonb_build_object('address', v.pickup_address, 'lat', v.pickup_lat, 'lng', v.pickup_lng),
      'riders', (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.rider_name, 'group_size', r.group_size, 'status', r.status, 'arrived_at', r.arrived_at) ORDER BY r.requested_at, r.id)
        FROM public.ride_requests r WHERE r.run_id = v_run AND r.status IN ('assigned', 'arrived', 'picked_up')));
  END IF;
  SELECT jsonb_build_object('id', r.id, 'name', r.rider_name, 'group_size', r.group_size, 'address', r.address, 'lat', r.lat, 'lng', r.lng) INTO v_stop
  FROM public.ride_requests r WHERE r.run_id = v_run AND r.status = 'picked_up' ORDER BY r.drop_order LIMIT 1;
  RETURN v_base || jsonb_build_object('stage', 'driving', 'stop', v_stop,
    'stops_left', (SELECT count(*) FROM public.ride_requests r WHERE r.run_id = v_run AND r.status = 'picked_up'));
END;
$$;

-- arrived: the car is at the pickup point. picked_up and no_show: one rider there. dropped_off: the current stop.
-- Sending the same step twice changes nothing the second time. Returns the event, for the server to fill the next car.
CREATE OR REPLACE FUNCTION public.ride_driver_step(p_event_id uuid, p_token_hash text, p_request_id uuid, p_step text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  d public.ride_drivers := public.ride_driver_for(p_event_id, p_token_hash);
  r public.ride_requests;
  v_run uuid;
  v_minutes numeric;
BEGIN
  IF d.id IS NULL OR d.approved_at IS NULL OR d.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'You aren''t driving for this event.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.ride_events v WHERE v.event_id = d.event_id FOR UPDATE;
  SELECT n.id INTO v_run FROM public.ride_runs n WHERE n.driver_id = d.id AND n.finished_at IS NULL;

  IF p_step = 'arrived' THEN
    UPDATE public.ride_requests SET status = 'arrived', arrived_at = now() WHERE run_id = v_run AND status = 'assigned';
    RETURN d.event_id;
  END IF;

  SELECT q.* INTO r FROM public.ride_requests q JOIN public.ride_runs n ON n.id = q.run_id
  WHERE q.id = p_request_id AND n.driver_id = d.id FOR UPDATE OF q;
  -- Someone else's rider, one who has cancelled, or the same tap again.
  IF r.id IS NULL OR r.status = p_step THEN RETURN d.event_id; END IF;
  IF r.status = 'cancelled' THEN
    RAISE EXCEPTION 'This rider cancelled.' USING ERRCODE = 'P0001';
  END IF;

  IF p_step = 'picked_up' AND r.status = 'arrived' THEN
    UPDATE public.ride_requests SET status = 'picked_up', picked_up_at = now() WHERE id = r.id;
  ELSIF p_step = 'no_show' AND r.status = 'arrived' THEN
    SELECT coalesce((s.options ->> 'noShowMinutes')::numeric, 5) INTO v_minutes FROM public.ride_events v LEFT JOIN public.ride_settings s ON s.org_id = v.org_id WHERE v.event_id = d.event_id;
    IF now() < r.arrived_at + v_minutes * interval '1 minute' THEN
      RAISE EXCEPTION 'Give them a few more minutes first.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.ride_requests SET status = 'no_show', ended_at = now() WHERE id = r.id;
    PERFORM public.ride_finish_empty_run(v_run);
  ELSIF p_step = 'dropped_off' AND r.status = 'picked_up' THEN
    IF EXISTS (SELECT 1 FROM public.ride_requests o WHERE o.run_id = r.run_id AND (o.status IN ('assigned', 'arrived') OR (o.status = 'picked_up' AND o.drop_order < r.drop_order))) THEN
      RAISE EXCEPTION 'That isn''t the current stop.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.ride_requests SET status = 'dropped_off' WHERE id = r.id;
    PERFORM public.ride_finish_empty_run(v_run);
  ELSE
    RAISE EXCEPTION 'That step doesn''t fit right now. Refresh and try again.' USING ERRCODE = 'P0001';
  END IF;
  RETURN d.event_id;
END;
$$;

-- ── Officers ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ride_check_officer(p_event_id uuid)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid;
BEGIN
  SELECT e.org_id INTO v_org FROM public.events e WHERE e.id = p_event_id;
  IF v_org IS NULL OR (SELECT auth.uid()) IS NULL OR NOT public.has_permission(v_org, 'manage_rides') OR NOT public.ride_switch_on(v_org) THEN
    RAISE EXCEPTION 'You can''t run rides for this event.' USING ERRCODE = '42501';
  END IF;
  RETURN v_org;
END;
$$;

-- Turns rides on for an event, or changes where and who to call. A new code hash replaces the old code.
CREATE OR REPLACE FUNCTION public.ride_open_event(p_event_id uuid, p_address text, p_lat double precision, p_lng double precision, p_officer_phone text, p_code_hash text, p_code_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := public.ride_check_officer(p_event_id);
BEGIN
  INSERT INTO public.ride_events AS v (event_id, org_id, pickup_address, pickup_lat, pickup_lng, officer_phone, code_hash, code_version, opened_by)
  VALUES (p_event_id, v_org, btrim(p_address), p_lat, p_lng, p_officer_phone, p_code_hash, p_code_version, (SELECT auth.uid()))
  ON CONFLICT (event_id) DO UPDATE SET pickup_address = excluded.pickup_address, pickup_lat = excluded.pickup_lat, pickup_lng = excluded.pickup_lng,
    officer_phone = excluded.officer_phone, code_hash = excluded.code_hash, code_version = excluded.code_version, closed_at = NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.ride_create_link(p_event_id uuid, p_link_id uuid, p_kind text, p_label text, p_token_hash text, p_rider_limit integer, p_counts_link_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ride_check_officer(p_event_id);
  IF p_counts_link_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.ride_links l WHERE l.id = p_counts_link_id AND l.event_id = p_event_id AND l.kind = 'rider') THEN
    RAISE EXCEPTION 'We couldn''t find that link.' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.ride_links (id, event_id, kind, label, token_hash, rider_limit, counts_link_id, created_by)
  VALUES (p_link_id, p_event_id, p_kind, btrim(p_label), p_token_hash, p_rider_limit, p_counts_link_id, (SELECT auth.uid()))
  ON CONFLICT (id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.ride_revoke_link(p_link_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ride_check_officer((SELECT l.event_id FROM public.ride_links l WHERE l.id = p_link_id));
  UPDATE public.ride_links SET revoked_at = now() WHERE (id = p_link_id OR counts_link_id = p_link_id) AND revoked_at IS NULL;
END;
$$;

-- The whole night for an officer: the line, the cars and the links. Never an address or a rider's phone.
CREATE OR REPLACE FUNCTION public.ride_board(p_event_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ride_check_officer(p_event_id);
  RETURN (SELECT jsonb_build_object(
    'open', public.ride_is_open(v.event_id), 'closed', v.closed_at IS NOT NULL, 'pickup_address', v.pickup_address, 'pickup_lat', v.pickup_lat, 'pickup_lng', v.pickup_lng,
    'officer_phone', v.officer_phone, 'code_version', v.code_version, 'code_hash', v.code_hash, 'last_call_at', v.last_call_at, 'ends_at', public.ride_event_ends(v.event_id),
    'settings', coalesce((SELECT s.options FROM public.ride_settings s WHERE s.org_id = v.org_id), '{}'),
    'home', (SELECT coalesce(sum(r.group_size), 0) FROM public.ride_requests r WHERE r.event_id = v.event_id AND r.status = 'dropped_off'),
    'requests', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.rider_name, 'group_size', r.group_size, 'status', r.status, 'requested_at', r.requested_at,
        'times_passed', r.times_passed, 'front_reason', r.front_reason, 'front', r.front_at IS NOT NULL, 'driver_id', n.driver_id, 'for_someone_else', r.for_someone_else)
        ORDER BY r.front_at IS NULL, r.requested_at, r.id), '[]')
      FROM public.ride_requests r LEFT JOIN public.ride_runs n ON n.id = r.run_id WHERE r.event_id = v.event_id AND r.status IN ('waiting', 'assigned', 'arrived', 'picked_up', 'no_show')),
    'drivers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.first_name, 'phone', d.phone, 'car', d.car, 'seats', d.seats, 'confirmed', d.confirmed_at IS NOT NULL,
        'approved', d.approved_at IS NOT NULL, 'on_duty', d.on_duty, 'ended', d.ended_at IS NOT NULL, 'back_at', d.back_at, 'outside', d.user_id IS NULL, 'from', l.label) ORDER BY d.created_at), '[]')
      FROM public.ride_drivers d LEFT JOIN public.ride_links l ON l.id = d.link_id WHERE d.event_id = v.event_id),
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'label', l.label, 'rider_limit', l.rider_limit, 'counts_link_id', l.counts_link_id, 'token_hash', l.token_hash,
        'riders', (SELECT coalesce(sum(r.group_size), 0) FROM public.ride_requests r WHERE r.link_id = l.id AND r.status <> 'cancelled')) ORDER BY l.created_at), '[]')
      FROM public.ride_links l WHERE l.event_id = v.event_id AND l.revoked_at IS NULL))
    FROM public.ride_events v WHERE v.event_id = p_event_id);
END;
$$;

-- For someone who is sick, alone or feels unsafe. The reason is kept with who gave it.
CREATE OR REPLACE FUNCTION public.ride_move_to_front(p_request_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.ride_check_officer((SELECT r.event_id FROM public.ride_requests r WHERE r.id = p_request_id));
  IF btrim(coalesce(p_reason, '')) = '' THEN RAISE EXCEPTION 'Say why they go first.' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.ride_requests SET front_at = now(), front_by = (SELECT auth.uid()), front_reason = left(btrim(p_reason), 200) WHERE id = p_request_id AND status = 'waiting';
  IF NOT FOUND THEN RAISE EXCEPTION 'They aren''t waiting any more.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

-- Ends a ride for someone who left another way, or whose phone can't.
CREATE OR REPLACE FUNCTION public.ride_end_request(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid := (SELECT r.event_id FROM public.ride_requests r WHERE r.id = p_request_id); v_run uuid;
BEGIN
  PERFORM public.ride_check_officer(v_event);
  PERFORM 1 FROM public.ride_events v WHERE v.event_id = v_event FOR UPDATE;
  UPDATE public.ride_requests SET status = 'cancelled' WHERE id = p_request_id AND status IN ('waiting', 'assigned', 'arrived', 'no_show') RETURNING run_id INTO v_run;
  PERFORM public.ride_finish_empty_run(v_run);
END;
$$;

-- ── Who may call what ────────────────────────────────────────
DO $$
DECLARE f text;
BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'ride\_%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', f);
  END LOOP;
END $$;
-- The server, after it has hashed what the phone sent.
GRANT EXECUTE ON FUNCTION public.ride_open(text, text, uuid, uuid), public.ride_wrong_codes(text), public.ride_status(text), public.ride_cancel(text), public.ride_rejoin(text),
  public.ride_request(uuid, uuid, uuid, text, text, text, boolean, integer, text, double precision, double precision),
  public.ride_dispatch_input(uuid), public.ride_reserve_run(uuid, uuid, uuid[], uuid[]) TO service_role;
-- A signed-in driver, and the server for an outside driver's phone.
GRANT EXECUTE ON FUNCTION public.ride_driver_view(uuid, text), public.ride_driver_step(uuid, text, uuid, text) TO authenticated, service_role;
-- Officers. Each checks manage_rides for the event's chapter.
GRANT EXECUTE ON FUNCTION public.ride_open_event(uuid, text, double precision, double precision, text, text, integer), public.ride_board(uuid), public.ride_revoke_link(uuid),
  public.ride_create_link(uuid, uuid, text, text, text, integer, uuid), public.ride_move_to_front(uuid, text), public.ride_end_request(uuid) TO authenticated;
