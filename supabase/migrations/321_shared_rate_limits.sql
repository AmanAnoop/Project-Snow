-- 321: request limits counted in the database, so every server shares one count.
--
-- take_rate_limit(key, limit, seconds) counts one request and says whether it
-- is allowed. The app sends a keyed hash, so no address or email is stored.
-- Rows are only counters: finished ones are cleared as new requests come in.
-- Server only. Additive, safe to run twice.
CREATE TABLE IF NOT EXISTS public.rate_limits (
  key text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 200),
  hits integer NOT NULL,
  resets_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_resets_at ON public.rate_limits(resets_at);
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limits FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE public.rate_limits IS 'Request counters. Read and written only through take_rate_limit().';

CREATE OR REPLACE FUNCTION public.take_rate_limit(p_key text, p_limit integer, p_seconds integer)
RETURNS TABLE (allowed boolean, retry_after integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_hits integer;
  v_resets timestamptz;
BEGIN
  IF p_limit < 1 OR p_seconds NOT BETWEEN 1 AND 86400 THEN
    RAISE EXCEPTION 'A limit needs at least one request and a window of up to a day.' USING ERRCODE = '22023';
  END IF;
  -- One statement, so two servers asking at the same moment are both counted.
  INSERT INTO public.rate_limits AS r (key, hits, resets_at)
  VALUES (p_key, 1, v_now + make_interval(secs => p_seconds))
  ON CONFLICT (key) DO UPDATE SET
    -- Once over the limit the count stops, so it can't grow without end.
    hits = CASE WHEN r.resets_at <= v_now THEN 1 ELSE LEAST(r.hits, p_limit) + 1 END,
    resets_at = CASE WHEN r.resets_at <= v_now THEN EXCLUDED.resets_at ELSE r.resets_at END
  RETURNING r.hits, r.resets_at INTO v_hits, v_resets;

  -- A few finished counters go each time. Ones another server is using are left alone.
  DELETE FROM public.rate_limits WHERE key IN (
    SELECT o.key FROM public.rate_limits o WHERE o.resets_at < v_now - interval '1 minute' AND o.key <> p_key
    ORDER BY o.resets_at LIMIT 5 FOR UPDATE SKIP LOCKED);

  RETURN QUERY SELECT v_hits <= p_limit,
    CASE WHEN v_hits <= p_limit THEN 0 ELSE GREATEST(1, ceil(extract(epoch FROM v_resets - v_now))::integer) END;
END;
$$;
REVOKE ALL ON FUNCTION public.take_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_rate_limit(text, integer, integer) TO service_role;
