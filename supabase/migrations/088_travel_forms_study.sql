-- 088: travel waivers + seating, study-hours goal overrides and verification rule.
-- Additive and re-runnable. Nothing is dropped. Forms need no schema change
-- (forms.due_date, forms.event_id and form_responses already exist).
--
--  1. greek_travel_trips.waiver_form_id — the form members must sign before travel.
--  2. greek_trip_rsvps.confirmed_at / confirmed_by — an officer confirms someone who is
--     going; refused (trigger) while the trip's waiver is unsigned, and only officers
--     may confirm. Leaving "attending" clears the confirmation.
--  3. greek_trip_drivers / greek_trip_riders — cars with passenger seats and who rides
--     in them. Trigger fills org_id from the trip and refuses a full car.
--  4. study_hours_goal_overrides — a member's own weekly goal (academic probation).
--     Readable by officers and that member only; written by officers.
--  5. study_hours verification — only officers verify, never their own session
--     (trigger; members could previously insert a row that was already "verified").

-- ── 1. Trip waiver ───────────────────────────────────────────
ALTER TABLE public.greek_travel_trips
  ADD COLUMN IF NOT EXISTS waiver_form_id uuid REFERENCES public.forms(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_greek_travel_trips_waiver_form ON public.greek_travel_trips(waiver_form_id);

-- ── 2. RSVP confirmation ─────────────────────────────────────
ALTER TABLE public.greek_trip_rsvps
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_greek_trip_rsvps_confirmed_by ON public.greek_trip_rsvps(confirmed_by);

CREATE OR REPLACE FUNCTION public.greek_trip_rsvps_confirm_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_waiver uuid;
  v_uid uuid := (SELECT auth.uid());
BEGIN
  -- Only people who are going stay confirmed.
  IF NEW.status IS DISTINCT FROM 'attending' THEN
    NEW.confirmed_at := NULL;
    NEW.confirmed_by := NULL;
    RETURN NEW;
  END IF;

  IF NEW.confirmed_at IS NULL THEN
    NEW.confirmed_by := NULL;
    RETURN NEW;
  END IF;

  -- Already confirmed and unchanged: nothing to check.
  IF TG_OP = 'UPDATE' AND OLD.confirmed_at IS NOT NULL
     AND OLD.confirmed_at = NEW.confirmed_at
     AND OLD.member_id = NEW.member_id THEN
    NEW.confirmed_by := OLD.confirmed_by;
    RETURN NEW;
  END IF;

  SELECT t.org_id, t.waiver_form_id INTO v_org, v_waiver
  FROM public.greek_travel_trips t WHERE t.id = NEW.trip_id;

  -- End-user sessions: officers only. Service role (no auth.uid()) is trusted.
  IF v_uid IS NOT NULL THEN
    IF NOT public.is_org_officer(v_org) THEN
      RAISE EXCEPTION 'Only officers can confirm trip attendees' USING ERRCODE = '42501';
    END IF;
    NEW.confirmed_by := v_uid;
  END IF;

  IF v_waiver IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.form_responses r
    WHERE r.form_id = v_waiver AND r.member_id = NEW.member_id
  ) THEN
    RAISE EXCEPTION 'This member has not signed the trip waiver yet' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greek_trip_rsvps_confirm_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS greek_trip_rsvps_confirm_guard ON public.greek_trip_rsvps;
CREATE TRIGGER greek_trip_rsvps_confirm_guard
  BEFORE INSERT OR UPDATE ON public.greek_trip_rsvps
  FOR EACH ROW EXECUTE FUNCTION public.greek_trip_rsvps_confirm_guard();

-- ── 3. Drivers and riders ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.greek_trip_drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  trip_id uuid NOT NULL REFERENCES public.greek_travel_trips(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  seats int NOT NULL DEFAULT 3 CHECK (seats >= 0 AND seats <= 15),
  vehicle text CHECK (vehicle IS NULL OR length(vehicle) <= 120),
  notes text CHECK (notes IS NULL OR length(notes) <= 500),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trip_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_greek_trip_drivers_org ON public.greek_trip_drivers(org_id);
CREATE INDEX IF NOT EXISTS idx_greek_trip_drivers_trip ON public.greek_trip_drivers(trip_id);
CREATE INDEX IF NOT EXISTS idx_greek_trip_drivers_member ON public.greek_trip_drivers(member_id);
CREATE INDEX IF NOT EXISTS idx_greek_trip_drivers_created_by ON public.greek_trip_drivers(created_by);

CREATE TABLE IF NOT EXISTS public.greek_trip_riders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  trip_id uuid NOT NULL REFERENCES public.greek_travel_trips(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES public.greek_trip_drivers(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trip_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_greek_trip_riders_org ON public.greek_trip_riders(org_id);
CREATE INDEX IF NOT EXISTS idx_greek_trip_riders_trip ON public.greek_trip_riders(trip_id);
CREATE INDEX IF NOT EXISTS idx_greek_trip_riders_driver ON public.greek_trip_riders(driver_id);
CREATE INDEX IF NOT EXISTS idx_greek_trip_riders_member ON public.greek_trip_riders(member_id);

-- org_id always comes from the trip (no cross-chapter rows); members belong to that chapter.
CREATE OR REPLACE FUNCTION public.greek_trip_drivers_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT t.org_id INTO v_org FROM public.greek_travel_trips t WHERE t.id = NEW.trip_id;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = '23503';
  END IF;
  NEW.org_id := v_org;
  IF NOT EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = NEW.member_id AND m.org_id = v_org) THEN
    RAISE EXCEPTION 'Driver is not a member of this chapter' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.seats < (SELECT count(*) FROM public.greek_trip_riders r WHERE r.driver_id = NEW.id) THEN
    RAISE EXCEPTION 'This car already has more riders than % seats', NEW.seats USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greek_trip_drivers_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS greek_trip_drivers_guard ON public.greek_trip_drivers;
CREATE TRIGGER greek_trip_drivers_guard
  BEFORE INSERT OR UPDATE ON public.greek_trip_drivers
  FOR EACH ROW EXECUTE FUNCTION public.greek_trip_drivers_guard();

CREATE OR REPLACE FUNCTION public.greek_trip_riders_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_driver public.greek_trip_drivers%ROWTYPE;
  v_taken int;
BEGIN
  SELECT * INTO v_driver FROM public.greek_trip_drivers d WHERE d.id = NEW.driver_id FOR UPDATE;
  IF v_driver.id IS NULL OR v_driver.trip_id <> NEW.trip_id THEN
    RAISE EXCEPTION 'That driver is not on this trip' USING ERRCODE = '23514';
  END IF;
  NEW.org_id := v_driver.org_id;
  IF v_driver.member_id = NEW.member_id THEN
    RAISE EXCEPTION 'A driver cannot ride in their own car' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM public.greek_trip_drivers d WHERE d.trip_id = NEW.trip_id AND d.member_id = NEW.member_id) THEN
    RAISE EXCEPTION 'This member is driving on this trip' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = NEW.member_id AND m.org_id = v_driver.org_id) THEN
    RAISE EXCEPTION 'Rider is not a member of this chapter' USING ERRCODE = '23514';
  END IF;
  SELECT count(*) INTO v_taken FROM public.greek_trip_riders r
  WHERE r.driver_id = NEW.driver_id AND r.id <> NEW.id;
  IF v_taken >= v_driver.seats THEN
    RAISE EXCEPTION 'This car is full (% seats)', v_driver.seats USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greek_trip_riders_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS greek_trip_riders_guard ON public.greek_trip_riders;
CREATE TRIGGER greek_trip_riders_guard
  BEFORE INSERT OR UPDATE ON public.greek_trip_riders
  FOR EACH ROW EXECUTE FUNCTION public.greek_trip_riders_guard();

ALTER TABLE public.greek_trip_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.greek_trip_riders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS greek_trip_drivers_select ON public.greek_trip_drivers;
CREATE POLICY greek_trip_drivers_select ON public.greek_trip_drivers
  FOR SELECT TO authenticated USING (public.is_org_member(org_id));
DROP POLICY IF EXISTS greek_trip_drivers_insert ON public.greek_trip_drivers;
CREATE POLICY greek_trip_drivers_insert ON public.greek_trip_drivers
  FOR INSERT TO authenticated WITH CHECK (public.is_org_officer(org_id));
DROP POLICY IF EXISTS greek_trip_drivers_update ON public.greek_trip_drivers;
CREATE POLICY greek_trip_drivers_update ON public.greek_trip_drivers
  FOR UPDATE TO authenticated USING (public.is_org_officer(org_id)) WITH CHECK (public.is_org_officer(org_id));
DROP POLICY IF EXISTS greek_trip_drivers_delete ON public.greek_trip_drivers;
CREATE POLICY greek_trip_drivers_delete ON public.greek_trip_drivers
  FOR DELETE TO authenticated USING (public.is_org_officer(org_id));

DROP POLICY IF EXISTS greek_trip_riders_select ON public.greek_trip_riders;
CREATE POLICY greek_trip_riders_select ON public.greek_trip_riders
  FOR SELECT TO authenticated USING (public.is_org_member(org_id));
DROP POLICY IF EXISTS greek_trip_riders_insert ON public.greek_trip_riders;
CREATE POLICY greek_trip_riders_insert ON public.greek_trip_riders
  FOR INSERT TO authenticated WITH CHECK (public.is_org_officer(org_id));
DROP POLICY IF EXISTS greek_trip_riders_update ON public.greek_trip_riders;
CREATE POLICY greek_trip_riders_update ON public.greek_trip_riders
  FOR UPDATE TO authenticated USING (public.is_org_officer(org_id)) WITH CHECK (public.is_org_officer(org_id));
DROP POLICY IF EXISTS greek_trip_riders_delete ON public.greek_trip_riders;
CREATE POLICY greek_trip_riders_delete ON public.greek_trip_riders
  FOR DELETE TO authenticated USING (public.is_org_officer(org_id));

-- ── 4. Study-hours goal overrides ────────────────────────────
CREATE TABLE IF NOT EXISTS public.study_hours_goal_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  weekly_goal numeric(5,1) NOT NULL CHECK (weekly_goal > 0 AND weekly_goal <= 168),
  reason text CHECK (reason IS NULL OR length(reason) <= 200),
  set_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_study_hours_goal_overrides_member ON public.study_hours_goal_overrides(member_id);
CREATE INDEX IF NOT EXISTS idx_study_hours_goal_overrides_set_by ON public.study_hours_goal_overrides(set_by);

CREATE OR REPLACE FUNCTION public.study_hours_goal_overrides_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = NEW.member_id AND m.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'Member is not in this chapter' USING ERRCODE = '23514';
  END IF;
  NEW.updated_at := now();
  IF (SELECT auth.uid()) IS NOT NULL THEN
    NEW.set_by := (SELECT auth.uid());
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.study_hours_goal_overrides_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS study_hours_goal_overrides_guard ON public.study_hours_goal_overrides;
CREATE TRIGGER study_hours_goal_overrides_guard
  BEFORE INSERT OR UPDATE ON public.study_hours_goal_overrides
  FOR EACH ROW EXECUTE FUNCTION public.study_hours_goal_overrides_guard();

ALTER TABLE public.study_hours_goal_overrides ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS study_hours_goal_overrides_select ON public.study_hours_goal_overrides;
CREATE POLICY study_hours_goal_overrides_select ON public.study_hours_goal_overrides
  FOR SELECT TO authenticated USING (
    public.is_org_officer(org_id)
    OR EXISTS (
      SELECT 1 FROM public.member_profiles m
      WHERE m.id = member_id AND m.user_id = (SELECT auth.uid())
    )
  );
DROP POLICY IF EXISTS study_hours_goal_overrides_insert ON public.study_hours_goal_overrides;
CREATE POLICY study_hours_goal_overrides_insert ON public.study_hours_goal_overrides
  FOR INSERT TO authenticated WITH CHECK (public.is_org_officer(org_id));
DROP POLICY IF EXISTS study_hours_goal_overrides_update ON public.study_hours_goal_overrides;
CREATE POLICY study_hours_goal_overrides_update ON public.study_hours_goal_overrides
  FOR UPDATE TO authenticated USING (public.is_org_officer(org_id)) WITH CHECK (public.is_org_officer(org_id));
DROP POLICY IF EXISTS study_hours_goal_overrides_delete ON public.study_hours_goal_overrides;
CREATE POLICY study_hours_goal_overrides_delete ON public.study_hours_goal_overrides
  FOR DELETE TO authenticated USING (public.is_org_officer(org_id));

-- ── 5. Study-hours verification ──────────────────────────────
CREATE INDEX IF NOT EXISTS idx_study_hours_verified_by ON public.study_hours(verified_by);

CREATE OR REPLACE FUNCTION public.study_hours_verify_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_changing boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_changing := NEW.verified_at IS NOT NULL OR NEW.verified_by IS NOT NULL;
  ELSE
    v_changing := NEW.verified_at IS DISTINCT FROM OLD.verified_at
               OR NEW.verified_by IS DISTINCT FROM OLD.verified_by;
  END IF;

  -- Service role (no auth.uid()) is trusted; nothing to check if verification is unchanged.
  IF NOT v_changing OR v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_org_officer(NEW.org_id) THEN
    RAISE EXCEPTION 'Only officers can verify study hours' USING ERRCODE = '42501';
  END IF;

  IF NEW.verified_at IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = NEW.member_id AND m.user_id = v_uid) THEN
      RAISE EXCEPTION 'You cannot verify your own study hours' USING ERRCODE = '42501';
    END IF;
    NEW.verified_by := v_uid;
  ELSE
    NEW.verified_by := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.study_hours_verify_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS study_hours_verify_guard ON public.study_hours;
CREATE TRIGGER study_hours_verify_guard
  BEFORE INSERT OR UPDATE ON public.study_hours
  FOR EACH ROW EXECUTE FUNCTION public.study_hours_verify_guard();

COMMENT ON TABLE public.study_hours_goal_overrides IS
  'Per-member weekly study-hours goal (e.g. academic probation). Overrides organizations.settings.study_hours_weekly_goal. Visible to officers and the member only.';
