-- Scheduled messages were sent with no claim step: the 15-minute job and the
-- "send now" button (or two overlapping job runs) could both pick up the same
-- message and send it twice. A sender now moves the row to 'sending' first,
-- and only the one whose update lands sends it.

ALTER TABLE scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_status_check;
ALTER TABLE scheduled_messages
  ADD CONSTRAINT scheduled_messages_status_check
  CHECK (status IN ('scheduled', 'sending', 'sent', 'cancelled', 'failed'));

-- Returns true only for the caller that takes the message.
CREATE OR REPLACE FUNCTION claim_scheduled_message(p_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_claimed UUID;
BEGIN
  UPDATE scheduled_messages
  SET status = 'sending'
  WHERE id = p_id AND status = 'scheduled' AND scheduled_for <= now()
  RETURNING id INTO v_claimed;
  RETURN v_claimed IS NOT NULL;
END;
$$;
