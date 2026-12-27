-- 356: when something breaks on the server, the platform's staff hear about it (#327), with the notices they already
-- get for scheduled jobs (322). Server only. Add-only, safe to run twice.
--
-- One row for each kind of error in one place, with a count. Never what someone typed, who they are, or an amount:
-- lib/observability/server-errors.ts removes that before anything is sent here.
CREATE TABLE IF NOT EXISTS public.server_errors (
  fingerprint text PRIMARY KEY CHECK (length(fingerprint) BETWEEN 1 AND 64),
  place text NOT NULL CHECK (length(place) <= 200),
  kind text NOT NULL CHECK (length(kind) <= 60),
  detail text CHECK (length(detail) <= 200),
  times bigint NOT NULL DEFAULT 0,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  told_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_server_errors_last ON public.server_errors(last_at DESC);
CREATE INDEX IF NOT EXISTS idx_server_errors_told ON public.server_errors(told_at) WHERE told_at IS NOT NULL;
ALTER TABLE public.server_errors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.server_errors FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.server_errors TO service_role;
COMMENT ON TABLE public.server_errors IS 'Kinds of server errors, for the platform''s staff. Written only by record_server_error().';

-- Counts it, and says who to tell. The limits:
--   the same error is told once, and again at the earliest after six hours;
--   five different ones in an hour are told one by one, then a single notice says that much is failing.
CREATE OR REPLACE FUNCTION public.record_server_error(p_fingerprint text, p_place text, p_kind text, p_detail text, p_times integer, p_staff_emails text[])
RETURNS TABLE (title text, body text, user_ids uuid[]) LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE
  v_staff uuid[];
  v_tell text := p_fingerprint;
BEGIN
  -- One at a time, so two servers never tell the same thing twice.
  PERFORM pg_advisory_xact_lock(hashtextextended('server_errors', 327));
  INSERT INTO public.server_errors AS e (fingerprint, place, kind, detail, times)
  VALUES (p_fingerprint, left(p_place, 200), left(p_kind, 60), left(p_detail, 200), greatest(1, least(p_times, 100000)))
  ON CONFLICT (fingerprint) DO UPDATE SET times = e.times + excluded.times, last_at = now(), detail = excluded.detail;
  DELETE FROM public.server_errors WHERE last_at < now() - interval '30 days';

  IF EXISTS (SELECT 1 FROM public.server_errors e WHERE e.fingerprint = p_fingerprint AND e.told_at > now() - interval '6 hours') THEN RETURN; END IF;
  SELECT array_agg(u.id) INTO v_staff FROM auth.users u
  WHERE lower(u.email) = ANY (SELECT lower(btrim(m)) FROM unnest(p_staff_emails) m) AND u.email_confirmed_at IS NOT NULL;
  IF v_staff IS NULL THEN RETURN; END IF;

  IF (SELECT count(*) FROM public.server_errors e WHERE e.told_at > now() - interval '1 hour' AND e.fingerprint <> 'many') >= 5 THEN
    IF EXISTS (SELECT 1 FROM public.server_errors e WHERE e.fingerprint = 'many' AND e.told_at > now() - interval '1 hour') THEN RETURN; END IF;
    v_tell := 'many';
    INSERT INTO public.server_errors (fingerprint, place, kind, times) VALUES ('many', 'Several places', 'many', 0) ON CONFLICT (fingerprint) DO UPDATE SET last_at = now();
    title := 'Many things are failing on the site';
    body := 'More than five different errors in an hour. Open Platform admin, then Launch setup, to see them.';
  ELSE
    title := 'Something failed on the site';
    body := left(p_place, 120) || '. Open Platform admin, then Launch setup, to see what happened.';
  END IF;
  INSERT INTO public.notifications (user_id, org_id, type, title, body, link) SELECT s, NULL, 'scheduled_job', title, body, '/platform-admin' FROM unnest(v_staff) AS s;
  UPDATE public.server_errors SET told_at = now() WHERE fingerprint = v_tell;
  user_ids := v_staff;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.record_server_error(text, text, text, text, integer, text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_server_error(text, text, text, text, integer, text[]) TO service_role;
