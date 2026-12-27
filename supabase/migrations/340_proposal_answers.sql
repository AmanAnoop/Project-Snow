-- Shared event proposals: only the chapter that was asked accepts or declines
-- (the one that proposed answers suggested changes), only the one that proposed
-- cancels an unanswered one, either withdraws from an accepted one, and a
-- declined or cancelled proposal stays that way. Replaces the rule of 233.
-- Safe to run again.

CREATE OR REPLACE FUNCTION public.interchapter_proposal_answer()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_sent boolean;
  v_asked boolean;
  v_ok boolean;
BEGIN
  IF NOT public.is_end_user_session() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending';
    RETURN NEW;
  END IF;
  IF NEW.proposing_org_id IS DISTINCT FROM OLD.proposing_org_id OR NEW.target_org_id IS DISTINCT FROM OLD.target_org_id THEN
    RAISE EXCEPTION 'A proposal stays between the same two chapters.' USING ERRCODE = '42501';
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  v_sent := public.has_permission(OLD.proposing_org_id, 'manage_events');
  v_asked := public.has_permission(OLD.target_org_id, 'manage_events');
  v_ok := CASE
    WHEN OLD.status = 'pending' AND NEW.status IN ('accepted', 'declined', 'counter_proposed') THEN v_asked
    WHEN OLD.status = 'pending' AND NEW.status = 'cancelled' THEN v_sent
    WHEN OLD.status = 'counter_proposed' AND NEW.status = 'accepted' THEN v_sent
    WHEN OLD.status = 'counter_proposed' AND NEW.status = 'declined' THEN v_sent OR v_asked
    WHEN OLD.status = 'counter_proposed' AND NEW.status = 'cancelled' THEN v_sent
    WHEN OLD.status = 'accepted' AND NEW.status IN ('declined', 'cancelled') THEN v_sent OR v_asked
    ELSE false
  END;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'The other chapter has to answer this proposal.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.interchapter_proposal_answer() FROM PUBLIC, anon, authenticated;
