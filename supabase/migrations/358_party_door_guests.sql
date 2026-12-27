-- AMAN-2 (#233): guest settings, guest statuses and the door log, for the
-- party door (Release 2, behind the party_door switch in the app).
--
-- * event_guest_settings: one row per event. Members can read it (they need
--   to know how many guests they may bring); people who manage the event's
--   guest list change it.
-- * event_guests gains a host, a status, times, a hashed pass token and who
--   last changed it. Its existing read and insert rules are unchanged; a new
--   guard keeps a plain member's insert to an invited guest of their own,
--   within the event's settings. Status changes go through the door function
--   that #234 adds.
-- * event_door_log: every entry, exit, refusal and undo, with who did it and a
--   client_key so a retry from a phone is recorded once. Append-only.
--
-- Members can read event_guests (rule unchanged), so pass_token_hash must be
-- a SHA-256 of a random token of at least 128 bits (#234 issues them).
--
-- Walk-ins already saved in event_rsvps are counted once by event_occupancy
-- (#234), not copied here.
-- Add-only, safe to run twice.

CREATE TABLE IF NOT EXISTS public.event_guest_settings (
  event_id uuid PRIMARY KEY REFERENCES public.events(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  guests_per_member int NOT NULL DEFAULT 1 CHECK (guests_per_member BETWEEN 0 AND 20),
  who_may_bring text NOT NULL DEFAULT 'members' CHECK (who_may_bring IN ('members', 'officers', 'nobody')),
  closes_at timestamptz,
  capacity int CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 100000),
  host_inside_first boolean NOT NULL DEFAULT false,
  revision int NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.event_guests
  ADD COLUMN IF NOT EXISTS host_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'invited'
    CHECK (status IN ('invited', 'inside', 'left', 'turned_away', 'removed')),
  ADD COLUMN IF NOT EXISTS arrived_at timestamptz,
  ADD COLUMN IF NOT EXISTS left_at timestamptz,
  ADD COLUMN IF NOT EXISTS status_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS status_changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pass_token_hash text;

-- Existing guests: whoever added them is their host. Guests already marked as
-- checked in are inside (their arrival time was never kept, so it stays empty).
UPDATE public.event_guests SET host_user_id = added_by WHERE host_user_id IS NULL;
UPDATE public.event_guests SET status = 'inside', status_changed_at = created_at WHERE checked_in IS TRUE AND status = 'invited' AND status_changed_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS event_guests_pass_token_hash_key ON public.event_guests (pass_token_hash) WHERE pass_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_guests_event_host_idx ON public.event_guests (event_id, host_user_id);
CREATE INDEX IF NOT EXISTS idx_fk_event_guests_host_user_id ON public.event_guests (host_user_id);
CREATE INDEX IF NOT EXISTS idx_fk_event_guests_status_changed_by ON public.event_guests (status_changed_by);

CREATE TABLE IF NOT EXISTS public.event_door_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  -- A guest with door history can't be deleted out from under the log: they are
  -- taken off with the status "removed" instead. A member can always leave and
  -- have their profile deleted; the row stays, without them.
  guest_id uuid REFERENCES public.event_guests(id),
  member_id uuid REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('entry', 'exit', 'refusal', 'undo')),
  reason text CHECK (reason IS NULL OR length(reason) <= 300),
  undoes uuid REFERENCES public.event_door_log(id),
  actor_id uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  client_key uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, client_key),
  CHECK ((action = 'undo') = (undoes IS NOT NULL)),
  CHECK (action <> 'undo' OR (guest_id IS NULL AND member_id IS NULL))
);
CREATE INDEX IF NOT EXISTS event_door_log_event_idx ON public.event_door_log (event_id, created_at DESC);
-- A door action is undone at most once.
CREATE UNIQUE INDEX IF NOT EXISTS event_door_log_undoes_key ON public.event_door_log (undoes) WHERE undoes IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fk_event_door_log_org_id ON public.event_door_log (org_id);
CREATE INDEX IF NOT EXISTS idx_fk_event_door_log_guest_id ON public.event_door_log (guest_id);
CREATE INDEX IF NOT EXISTS idx_fk_event_door_log_member_id ON public.event_door_log (member_id);
CREATE INDEX IF NOT EXISTS idx_fk_event_door_log_actor_id ON public.event_door_log (actor_id);
CREATE INDEX IF NOT EXISTS idx_fk_event_guest_settings_org_id ON public.event_guest_settings (org_id);
CREATE INDEX IF NOT EXISTS idx_fk_event_guest_settings_updated_by ON public.event_guest_settings (updated_by);

-- Who runs the door for an event: the guest list or the scanner, by role,
-- seat or a one-night grant (has_event_permission, migration 104).
CREATE OR REPLACE FUNCTION public.can_run_event_door(p_event_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.has_event_permission(p_event_id, 'manage_guest_lists')
      OR public.has_event_permission(p_event_id, 'scan_tickets');
$$;

-- Settings and log rows belong to the event's own chapter.
CREATE OR REPLACE FUNCTION public.event_row_org_matches()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.events e WHERE e.id = NEW.event_id AND e.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'That event is not in this chapter.' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'event_door_log' THEN
    -- Asked of new rows only, so deleting a member later is never refused.
    IF NEW.action <> 'undo' AND num_nonnulls(NEW.guest_id, NEW.member_id) <> 1 THEN
      RAISE EXCEPTION 'A door action is about one guest or one member.' USING ERRCODE = '23514';
    END IF;
    IF NEW.guest_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.event_guests g WHERE g.id = NEW.guest_id AND g.event_id = NEW.event_id
    ) THEN
      RAISE EXCEPTION 'That guest is not on this event.' USING ERRCODE = '23514';
    END IF;
    IF NEW.member_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.member_profiles m WHERE m.id = NEW.member_id AND m.org_id = NEW.org_id
    ) THEN
      RAISE EXCEPTION 'That member is not in this chapter.' USING ERRCODE = '23514';
    END IF;
    IF NEW.undoes IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.event_door_log l WHERE l.id = NEW.undoes AND l.event_id = NEW.event_id AND l.action <> 'undo'
    ) THEN
      RAISE EXCEPTION 'Only a door action on this event can be undone.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.event_guest_settings_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  IF TG_OP = 'UPDATE' THEN
    IF NEW.event_id <> OLD.event_id OR NEW.org_id <> OLD.org_id THEN
      RAISE EXCEPTION 'Settings stay with their event.' USING ERRCODE = '23514';
    END IF;
    NEW.revision := OLD.revision + 1;
  ELSE
    NEW.revision := 1;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS event_guest_settings_org ON public.event_guest_settings;
CREATE TRIGGER event_guest_settings_org BEFORE INSERT OR UPDATE ON public.event_guest_settings
  FOR EACH ROW EXECUTE FUNCTION public.event_row_org_matches();
DROP TRIGGER IF EXISTS event_guest_settings_touch ON public.event_guest_settings;
CREATE TRIGGER event_guest_settings_touch BEFORE INSERT OR UPDATE ON public.event_guest_settings
  FOR EACH ROW EXECUTE FUNCTION public.event_guest_settings_touch();
DROP TRIGGER IF EXISTS event_door_log_org ON public.event_door_log;
CREATE TRIGGER event_door_log_org BEFORE INSERT ON public.event_door_log
  FOR EACH ROW EXECUTE FUNCTION public.event_row_org_matches();

-- The log keeps the server's time and the signed-in person, whatever was sent.
CREATE OR REPLACE FUNCTION public.event_door_log_stamp()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.created_at := now();
  IF auth.uid() IS NOT NULL THEN NEW.actor_id := auth.uid(); END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS event_door_log_stamp ON public.event_door_log;
CREATE TRIGGER event_door_log_stamp BEFORE INSERT ON public.event_door_log
  FOR EACH ROW EXECUTE FUNCTION public.event_door_log_stamp();

-- Only an active member of the event's chapter adds a guest, to an event that
-- hasn't ended or been cancelled. A plain member's guest is an invited guest
-- of their own, inside the event's guest settings (with no settings row, the
-- defaults: one guest each, members may bring, no closing time). Someone who
-- manages the event's guest list may add a guest for any member. Nobody sets
-- a pass token or door times by insert.
CREATE OR REPLACE FUNCTION public.event_guests_guard_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  v_settings public.event_guest_settings;
  v_count int;
BEGIN
  IF v_uid IS NULL THEN RETURN NEW; END IF; -- server jobs
  SELECT e.org_id INTO v_org FROM public.events e
  WHERE e.id = NEW.event_id AND e.status <> 'cancelled' AND coalesce(e.ends_at, e.starts_at) > now();
  -- Checked before any setting is read, so nothing about another chapter's event shows.
  IF v_org IS NULL OR public.org_role(v_org) IS NULL THEN
    RAISE EXCEPTION 'You can''t add guests to this event.' USING ERRCODE = '42501';
  END IF;
  NEW.added_by := v_uid;
  NEW.status := 'invited';
  NEW.checked_in := false;
  NEW.arrived_at := NULL;
  NEW.left_at := NULL;
  NEW.status_changed_at := NULL;
  NEW.status_changed_by := NULL;
  NEW.pass_token_hash := NULL;

  IF public.has_event_permission(NEW.event_id, 'manage_guest_lists') THEN
    NEW.host_user_id := coalesce(NEW.host_user_id, v_uid);
    IF NOT EXISTS (
      SELECT 1 FROM public.org_members m
      WHERE m.org_id = v_org AND m.user_id = NEW.host_user_id AND m.status NOT IN ('removed', 'pending_invite')
    ) THEN
      RAISE EXCEPTION 'The host must be in this chapter.' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  NEW.host_user_id := v_uid;
  -- Serialize one member's adds for one event, so two taps can't pass the limit.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.event_id::text || ':' || v_uid::text, 0));
  SELECT * INTO v_settings FROM public.event_guest_settings s WHERE s.event_id = NEW.event_id;
  IF NOT FOUND THEN
    v_settings.guests_per_member := 1;
    v_settings.who_may_bring := 'members';
    v_settings.closes_at := NULL;
  END IF;
  IF v_settings.who_may_bring = 'nobody' THEN
    RAISE EXCEPTION 'Guests are closed for this event.' USING ERRCODE = '42501';
  END IF;
  IF v_settings.who_may_bring = 'officers' AND NOT (public.has_permission(v_org, 'keep_event_records') OR public.has_permission(v_org, 'manage_events')) THEN
    RAISE EXCEPTION 'Only officers can bring guests to this event.' USING ERRCODE = '42501';
  END IF;
  IF v_settings.closes_at IS NOT NULL AND now() >= v_settings.closes_at THEN
    RAISE EXCEPTION 'The guest list for this event has closed.' USING ERRCODE = '42501';
  END IF;
  SELECT count(*) INTO v_count FROM public.event_guests g
  WHERE g.event_id = NEW.event_id AND g.host_user_id = v_uid AND g.status <> 'removed';
  IF v_count >= v_settings.guests_per_member THEN
    RAISE EXCEPTION 'You can bring % guest(s) to this event.', v_settings.guests_per_member USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS event_guests_guard_insert ON public.event_guests;
CREATE TRIGGER event_guests_guard_insert BEFORE INSERT ON public.event_guests
  FOR EACH ROW EXECUTE FUNCTION public.event_guests_guard_insert();

ALTER TABLE public.event_guest_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_door_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_guest_settings_select ON public.event_guest_settings;
CREATE POLICY event_guest_settings_select ON public.event_guest_settings FOR SELECT TO authenticated
  USING (public.is_active_org_member(org_id));
DROP POLICY IF EXISTS event_guest_settings_insert ON public.event_guest_settings;
CREATE POLICY event_guest_settings_insert ON public.event_guest_settings FOR INSERT TO authenticated
  WITH CHECK (public.has_event_permission(event_id, 'manage_guest_lists'));
DROP POLICY IF EXISTS event_guest_settings_update ON public.event_guest_settings;
CREATE POLICY event_guest_settings_update ON public.event_guest_settings FOR UPDATE TO authenticated
  USING (public.has_event_permission(event_id, 'manage_guest_lists'))
  WITH CHECK (public.has_event_permission(event_id, 'manage_guest_lists'));

-- Door staff and people who manage events read the log; door staff write it,
-- as themselves. No updates or deletes: an undo is a new row.
DROP POLICY IF EXISTS event_door_log_select ON public.event_door_log;
CREATE POLICY event_door_log_select ON public.event_door_log FOR SELECT TO authenticated
  USING (public.can_run_event_door(event_id) OR public.has_permission(org_id, 'manage_events'));
DROP POLICY IF EXISTS event_door_log_insert ON public.event_door_log;
CREATE POLICY event_door_log_insert ON public.event_door_log FOR INSERT TO authenticated
  WITH CHECK (public.can_run_event_door(event_id) AND actor_id = auth.uid());

REVOKE ALL ON public.event_guest_settings, public.event_door_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.event_guest_settings TO authenticated;
GRANT SELECT, INSERT ON public.event_door_log TO authenticated;

REVOKE ALL ON FUNCTION public.can_run_event_door(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_run_event_door(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.event_row_org_matches(), public.event_guest_settings_touch(), public.event_guests_guard_insert(), public.event_door_log_stamp() FROM PUBLIC, anon, authenticated;
