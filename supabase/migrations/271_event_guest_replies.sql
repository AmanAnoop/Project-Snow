-- 271: guests reply to an event by link, without an account (#227).
--
-- An officer turns on "Guests can reply by link" for one event (off by
-- default; the chapter's fast_events switch must be on too, checked by the
-- server). A guest gives a name and taps Going, Maybe or Can't go. The reply
-- is saved through submit_guest_reply, which only the server may call, keyed
-- by a random reply key the guest's phone keeps, so a repeated tap saves once
-- and the same phone can change its answer.
--
-- For an invite-only event, a guest sees neither its place nor its address
-- until an officer lets them in (guest_reply_view); a public event's page
-- already shows both. A let-in guest who changes their name must be let in
-- again. Officers who manage events see the replies (never a guest's reply
-- key) and let guests in; nobody else can read or change them. Additive, safe
-- to run twice.

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS guest_link_replies boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.events.guest_link_replies IS
  'Guests without an account may reply by link (migration 271). Off by default.';

CREATE TABLE IF NOT EXISTS public.event_guest_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  reply_key uuid NOT NULL UNIQUE,
  name text NOT NULL CONSTRAINT event_guest_replies_name_length CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  status text NOT NULL CONSTRAINT event_guest_replies_status CHECK (status IN ('going', 'maybe', 'declined')),
  let_in boolean NOT NULL DEFAULT false,
  let_in_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS event_guest_replies_event_idx ON public.event_guest_replies (event_id, created_at);
CREATE INDEX IF NOT EXISTS event_guest_replies_org_idx ON public.event_guest_replies (org_id);
CREATE INDEX IF NOT EXISTS event_guest_replies_let_in_by_idx ON public.event_guest_replies (let_in_by);

ALTER TABLE public.event_guest_replies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_guest_replies_officer_select ON public.event_guest_replies;
CREATE POLICY event_guest_replies_officer_select ON public.event_guest_replies
  FOR SELECT TO authenticated
  USING (public.has_permission(org_id, 'manage_events'));

DROP POLICY IF EXISTS event_guest_replies_officer_let_in ON public.event_guest_replies;
CREATE POLICY event_guest_replies_officer_let_in ON public.event_guest_replies
  FOR UPDATE TO authenticated
  USING (public.has_permission(org_id, 'manage_events'))
  WITH CHECK (public.has_permission(org_id, 'manage_events'));

-- Officers change only whether a guest is let in. Replies are written by the
-- function below; nobody inserts or deletes them directly.
REVOKE ALL ON public.event_guest_replies FROM PUBLIC, anon, authenticated;
-- Not reply_key: it is what lets a guest change their own reply.
GRANT SELECT (id, event_id, org_id, name, status, let_in, let_in_by, created_at, updated_at)
  ON public.event_guest_replies TO authenticated;
GRANT UPDATE (let_in) ON public.event_guest_replies TO authenticated;
GRANT ALL ON public.event_guest_replies TO service_role;

-- Who let a guest in, and when the row last changed, are stamped here.
CREATE OR REPLACE FUNCTION public.trg_event_guest_replies_stamp()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  NEW.updated_at := now();
  IF TG_OP = 'UPDATE' AND NEW.let_in IS DISTINCT FROM OLD.let_in THEN
    NEW.let_in_by := CASE WHEN NEW.let_in THEN auth.uid() ELSE NULL END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_event_guest_replies_stamp() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS event_guest_replies_stamp ON public.event_guest_replies;
CREATE TRIGGER event_guest_replies_stamp
  BEFORE UPDATE ON public.event_guest_replies
  FOR EACH ROW EXECUTE FUNCTION public.trg_event_guest_replies_stamp();

-- Most guest replies one event takes, so a shared link can't fill the table.
CREATE OR REPLACE FUNCTION public.guest_reply_limit()
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT 1000 $$;

/*
 * Saves a guest's reply. Server only. Returns the reply, or null when the
 * event doesn't take link replies now (unknown, draft, cancelled, started,
 * replies off, or full). The same reply key changes the same reply.
 */
CREATE OR REPLACE FUNCTION public.submit_guest_reply(
  p_event_id uuid,
  p_reply_key uuid,
  p_name text,
  p_status text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_event public.events%ROWTYPE;
  v_row public.event_guest_replies%ROWTYPE;
  v_name text := btrim(coalesce(p_name, ''));
BEGIN
  IF p_status NOT IN ('going', 'maybe', 'declined') OR char_length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'bad guest reply' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_event FROM public.events WHERE id = p_event_id;
  IF NOT FOUND
    OR NOT v_event.guest_link_replies
    OR NOT coalesce(v_event.rsvp_enabled, true)
    OR v_event.status IN ('draft', 'cancelled', 'past')
    OR v_event.starts_at <= now() THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_row FROM public.event_guest_replies WHERE reply_key = p_reply_key FOR UPDATE;
  IF FOUND THEN
    -- A key belongs to one event; another event's key is refused.
    IF v_row.event_id <> p_event_id THEN
      RAISE EXCEPTION 'reply key in use' USING ERRCODE = '23505';
    END IF;
    -- A new name is a new person to the officer who let the old one in.
    UPDATE public.event_guest_replies
      SET name = v_name, status = p_status, let_in = let_in AND name = v_name
      WHERE id = v_row.id RETURNING * INTO v_row;
  ELSE
    -- One reply at a time per event while counting, so the limit holds.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_event_id::text, 271));
    IF (SELECT count(*) FROM public.event_guest_replies WHERE event_id = p_event_id) >= public.guest_reply_limit() THEN
      RETURN NULL;
    END IF;
    INSERT INTO public.event_guest_replies (event_id, org_id, reply_key, name, status)
      VALUES (p_event_id, v_event.org_id, p_reply_key, v_name, p_status)
      ON CONFLICT (reply_key) DO NOTHING
      RETURNING * INTO v_row;
    IF NOT FOUND THEN
      -- The same phone, twice at once: change the reply the other try made.
      UPDATE public.event_guest_replies
        SET name = v_name, status = p_status, let_in = let_in AND name = v_name
        WHERE reply_key = p_reply_key AND event_id = p_event_id
        RETURNING * INTO v_row;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reply key in use' USING ERRCODE = '23505';
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('status', v_row.status, 'name', v_row.name, 'let_in', v_row.let_in);
END;
$$;
REVOKE ALL ON FUNCTION public.submit_guest_reply(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_guest_reply(uuid, uuid, text, text) TO service_role;

/*
 * What a guest's link shows. Server only. For an invite-only event the place
 * and address appear only once an officer has let this reply key in. Null when
 * the event doesn't take link replies, unless this guest was already let in.
 */
CREATE OR REPLACE FUNCTION public.guest_reply_view(p_event_id uuid, p_reply_key uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'id', e.id,
    'org_id', e.org_id,
    'title', e.title,
    'starts_at', e.starts_at,
    'ends_at', e.ends_at,
    'org_name', o.name,
    'open', e.guest_link_replies AND e.starts_at > now() AND coalesce(e.rsvp_enabled, true) AND e.status NOT IN ('past'),
    'invite_only', coalesce(e.is_private, false),
    'location', CASE WHEN NOT coalesce(e.is_private, false) OR coalesce(r.let_in, false) THEN e.location END,
    'address', CASE WHEN NOT coalesce(e.is_private, false) OR coalesce(r.let_in, false) THEN e.address END,
    'reply', CASE WHEN r.id IS NULL THEN NULL
      ELSE jsonb_build_object('name', r.name, 'status', r.status, 'let_in', r.let_in) END
  )
  FROM public.events e
  JOIN public.organizations o ON o.id = e.org_id
  LEFT JOIN public.event_guest_replies r ON r.event_id = e.id AND r.reply_key = p_reply_key
  WHERE e.id = p_event_id
    AND (e.guest_link_replies OR coalesce(r.let_in, false))
    AND e.status NOT IN ('draft', 'cancelled');
$$;
REVOKE ALL ON FUNCTION public.guest_reply_view(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_reply_view(uuid, uuid) TO service_role;
