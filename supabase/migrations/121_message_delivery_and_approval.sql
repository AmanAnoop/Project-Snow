-- Agent 05, fixes 5, 6 and 7, and the "nobody gets it twice" rule.
--
--  * message_deliveries: one row per person, per channel, per message.
--    - A unique key stops the same message going to the same person twice on
--      one channel, even when two jobs run at once.
--    - Texts are first recorded as "sent" when Twilio accepts them; Twilio's
--      status report later moves them to "delivered" or "failed".
--    - Large sends are worked through in batches by the scheduled-message
--      job, which claims rows with claim_message_deliveries().
--  * scheduled_messages gains a second-officer approval for texts to the whole
--    chapter. Emergencies skip it and are written to the activity log.
--
-- Additive and safe to run twice. Functions use search_path = ''.

-- ---------------------------------------------------------------------------
-- Who may send chapter messages. Mirrors `send_mass_texts` in
-- lib/permissions.ts (owner, president, recruitment chair). Replace with
-- has_permission() once the shared permission system lands.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_send_org_messages(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_members m
    WHERE m.org_id = p_org_id
      AND m.user_id = auth.uid()
      AND m.status NOT IN ('removed', 'pending_invite')
      AND m.role IN ('owner', 'president', 'recruitment_chair')
  );
$$;

REVOKE ALL ON FUNCTION public.can_send_org_messages(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_send_org_messages(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Approval columns on scheduled_messages
-- ---------------------------------------------------------------------------
ALTER TABLE public.scheduled_messages
  ADD COLUMN IF NOT EXISTS approval_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_emergency boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recipient_count integer,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz,
  -- Set once the job has written every recipient; until then no run treats
  -- the message as finished.
  ADD COLUMN IF NOT EXISTS recipients_ready_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_fk_scheduled_messages_approved_by ON public.scheduled_messages (approved_by);
CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due ON public.scheduled_messages (status, scheduled_for);

-- Two new states: waiting for a second officer, and turned down.
ALTER TABLE public.scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_status_check;
ALTER TABLE public.scheduled_messages ADD CONSTRAINT scheduled_messages_status_check
  CHECK (status = ANY (ARRAY['scheduled', 'sending', 'sent', 'cancelled', 'failed', 'pending_approval', 'rejected']));

-- True for a text to everyone in the chapter.
CREATE OR REPLACE FUNCTION public.is_chapter_wide_text(p_channel text, p_audience text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_channel = 'sms' AND COALESCE(p_audience, ARRAY['all']::text[]) && ARRAY['all', 'active']::text[];
$$;

CREATE OR REPLACE FUNCTION public.scheduled_message_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- Server jobs (no signed-in person) record progress freely.
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.created_by := v_uid;
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
    NEW.finished_at := NULL;
    NEW.recipients_ready_at := NULL;
    NEW.sent_at := NULL;

    IF NEW.channel IN ('sms', 'email') AND NOT public.can_send_org_messages(NEW.org_id) THEN
      RAISE EXCEPTION 'You do not have permission to send chapter texts or emails.' USING ERRCODE = '42501';
    END IF;

    IF NEW.is_emergency THEN
      IF NEW.channel <> 'sms' THEN
        RAISE EXCEPTION 'Only texts can be sent as an emergency.' USING ERRCODE = '22023';
      END IF;
      NEW.approval_required := false;
      NEW.status := 'scheduled';
      INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
      VALUES (NEW.org_id, v_uid, 'emergency_text', 'comms', NEW.id::text,
              jsonb_build_object('audience', NEW.audience, 'recipient_count', NEW.recipient_count));
    ELSIF public.is_chapter_wide_text(NEW.channel, NEW.audience) THEN
      NEW.approval_required := true;
      NEW.status := 'pending_approval';
    ELSE
      NEW.approval_required := false;
      NEW.status := 'scheduled';
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE by a signed-in person.
  IF NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.is_emergency IS DISTINCT FROM OLD.is_emergency
     OR NEW.approval_required IS DISTINCT FROM OLD.approval_required
     OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'This part of a scheduled message cannot be changed.' USING ERRCODE = '42501';
  END IF;

  IF OLD.status IN ('sending', 'sent', 'failed') AND (
       NEW.body IS DISTINCT FROM OLD.body OR NEW.audience IS DISTINCT FROM OLD.audience
       OR NEW.channel IS DISTINCT FROM OLD.channel OR NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'This message has already gone out.' USING ERRCODE = '42501';
  END IF;

  -- Approving: a second person who may send texts.
  IF OLD.status = 'pending_approval' AND NEW.status = 'scheduled' THEN
    IF NEW.approved_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'A second officer has to approve this text.' USING ERRCODE = '42501';
    END IF;
    IF v_uid = OLD.created_by THEN
      RAISE EXCEPTION 'Someone other than the writer has to approve this text.' USING ERRCODE = '42501';
    END IF;
    IF NOT public.can_send_org_messages(OLD.org_id) THEN
      RAISE EXCEPTION 'You do not have permission to approve chapter texts.' USING ERRCODE = '42501';
    END IF;
    NEW.approved_at := now();
    INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
    VALUES (OLD.org_id, v_uid, 'text_approved', 'comms', OLD.id::text,
            jsonb_build_object('written_by', OLD.created_by, 'recipient_count', OLD.recipient_count));
    RETURN NEW;
  END IF;

  IF NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
    RAISE EXCEPTION 'Approval can only be given by approving the message.' USING ERRCODE = '42501';
  END IF;

  IF OLD.approval_required AND OLD.status = 'pending_approval'
     AND NEW.status NOT IN ('pending_approval', 'cancelled', 'rejected') THEN
    RAISE EXCEPTION 'A second officer has to approve this text.' USING ERRCODE = '42501';
  END IF;

  IF OLD.status IN ('cancelled', 'rejected') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A cancelled message cannot be restarted. Write a new one.' USING ERRCODE = '42501';
  END IF;

  -- Changing an approved text sends it back for approval.
  IF OLD.approval_required AND OLD.status = 'scheduled' AND (
       NEW.body IS DISTINCT FROM OLD.body OR NEW.audience IS DISTINCT FROM OLD.audience
       OR NEW.channel IS DISTINCT FROM OLD.channel) THEN
    NEW.status := 'pending_approval';
    NEW.approved_by := NULL;
    NEW.approved_at := NULL;
  END IF;

  -- A text cannot become chapter-wide by editing its audience.
  IF NOT OLD.approval_required AND NOT OLD.is_emergency
     AND public.is_chapter_wide_text(NEW.channel, NEW.audience) THEN
    RAISE EXCEPTION 'To text the whole chapter, write a new message so a second officer can approve it.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_scheduled_message_rules ON public.scheduled_messages;
CREATE TRIGGER trg_scheduled_message_rules
  BEFORE INSERT OR UPDATE ON public.scheduled_messages
  FOR EACH ROW EXECUTE FUNCTION public.scheduled_message_rules();

-- ---------------------------------------------------------------------------
-- Deliveries
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.message_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- Same key + channel + person = the same message; it is never sent twice.
  dedupe_key text NOT NULL,
  scheduled_message_id uuid REFERENCES public.scheduled_messages(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  member_id uuid REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  recipient_name text,
  channel text NOT NULL CHECK (channel IN ('in_app', 'push', 'email', 'sms')),
  -- Phone or email used for this send (needed to send and to match Twilio's report).
  address text,
  recipient_key text GENERATED ALWAYS AS (COALESCE(user_id::text, lower(address))) STORED,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sending', 'sent', 'delivered', 'failed', 'skipped')),
  provider_id text,
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id IS NOT NULL OR address IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_message_deliveries_once
  ON public.message_deliveries (dedupe_key, channel, recipient_key);
CREATE INDEX IF NOT EXISTS idx_message_deliveries_provider ON public.message_deliveries (provider_id) WHERE provider_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_message_deliveries_scheduled ON public.message_deliveries (scheduled_message_id, status);
CREATE INDEX IF NOT EXISTS idx_message_deliveries_org ON public.message_deliveries (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fk_message_deliveries_user_id ON public.message_deliveries (user_id);
CREATE INDEX IF NOT EXISTS idx_fk_message_deliveries_member_id ON public.message_deliveries (member_id);

ALTER TABLE public.message_deliveries ENABLE ROW LEVEL SECURITY;

-- Read: the officers who send chapter messages. Nobody writes from the
-- browser; the server records every send with its own key.
DROP POLICY IF EXISTS message_deliveries_select ON public.message_deliveries;
CREATE POLICY message_deliveries_select ON public.message_deliveries
  FOR SELECT TO authenticated
  USING (org_id IS NOT NULL AND (SELECT public.can_send_org_messages(org_id)));

REVOKE INSERT, UPDATE, DELETE ON public.message_deliveries FROM anon, authenticated;

-- Takes the next batch of waiting deliveries for one message. Two jobs running
-- at once get different rows, so nobody is sent the message twice.
CREATE OR REPLACE FUNCTION public.claim_message_deliveries(p_scheduled_message_id uuid, p_limit integer)
RETURNS SETOF public.message_deliveries
LANGUAGE sql
SET search_path = ''
AS $$
  UPDATE public.message_deliveries d
  SET status = 'sending', updated_at = now()
  WHERE d.id IN (
    SELECT q.id FROM public.message_deliveries q
    WHERE q.scheduled_message_id = p_scheduled_message_id AND q.status = 'queued'
    ORDER BY q.created_at, q.id
    LIMIT GREATEST(LEAST(p_limit, 500), 0)
    FOR UPDATE SKIP LOCKED
  )
  RETURNING d.*;
$$;

REVOKE ALL ON FUNCTION public.claim_message_deliveries(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_message_deliveries(uuid, integer) TO service_role;

-- The approval and the delivery list are plain to read for the browser: give
-- the sending officers a way to approve without writing UPDATE by hand.
CREATE OR REPLACE FUNCTION public.review_scheduled_message(p_id uuid, p_approve boolean)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_status text;
BEGIN
  IF p_approve THEN
    UPDATE public.scheduled_messages
    SET status = 'scheduled', approved_by = auth.uid()
    WHERE id = p_id AND status = 'pending_approval'
    RETURNING status INTO v_status;
  ELSE
    UPDATE public.scheduled_messages
    SET status = 'rejected'
    WHERE id = p_id AND status = 'pending_approval'
    RETURNING status INTO v_status;
  END IF;
  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.review_scheduled_message(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_scheduled_message(uuid, boolean) TO authenticated, service_role;
