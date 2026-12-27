-- 290: alerts to a phone or browser belong to one person at a time.
--
-- When someone turns alerts on, or signs in on a device that already has them,
-- this moves the device to them in one step: either it is theirs and nobody
-- else's afterwards, or nothing changed. To take a device over, the request
-- must carry the device's own keys, which only that browser has.
-- Safe to run twice.
CREATE OR REPLACE FUNCTION public.claim_push_device(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to turn on alerts.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_endpoint, '') !~ '^https://' OR coalesce(p_p256dh, '') = '' OR coalesce(p_auth, '') = '' THEN
    RAISE EXCEPTION 'This device didn''t send what alerts need. Try again.' USING ERRCODE = '23514';
  END IF;
  -- Two people claiming the same device wait for each other; the last one has it.
  PERFORM pg_advisory_xact_lock(hashtextextended('push_device:' || p_endpoint, 0));
  IF EXISTS (
    SELECT 1 FROM public.push_subscriptions s
    WHERE s.endpoint = p_endpoint AND s.user_id <> v_uid AND (s.p256dh <> p_p256dh OR s.auth <> p_auth)
  ) THEN
    RAISE EXCEPTION 'Alerts for this device couldn''t be moved to you. Turn them off and on again.' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.push_subscriptions s WHERE s.endpoint = p_endpoint AND s.user_id <> v_uid;
  INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  VALUES (v_uid, p_endpoint, p_p256dh, p_auth, left(p_user_agent, 500))
  ON CONFLICT (user_id, endpoint) DO UPDATE
    SET p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_push_device(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_push_device(text, text, text, text) TO authenticated;

-- Adding a device goes through that step. People still read and remove their own.
REVOKE INSERT, UPDATE ON public.push_subscriptions FROM PUBLIC, anon, authenticated;
