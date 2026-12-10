-- A per-person daily cap on AI assistant requests. Every organization uses
-- the platform's one AI key, and the only limit before this was a counter
-- held in server memory, which resets whenever a server instance restarts
-- and is not shared between instances.

CREATE TABLE IF NOT EXISTS ai_usage_daily (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  requests INT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
ALTER TABLE ai_usage_daily ENABLE ROW LEVEL SECURITY;
-- No policies: only the server (service role) reads or writes it.

-- Reserves one request for today. Returns false when the person has
-- reached p_limit. Atomic, so parallel requests cannot overshoot.
CREATE OR REPLACE FUNCTION reserve_ai_quota(p_user_id UUID, p_limit INT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_day DATE := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  v_requests INT;
BEGIN
  INSERT INTO ai_usage_daily (user_id, day, requests) VALUES (p_user_id, v_day, 0)
  ON CONFLICT (user_id, day) DO NOTHING;

  UPDATE ai_usage_daily
  SET requests = requests + 1
  WHERE user_id = p_user_id AND day = v_day AND requests < p_limit
  RETURNING requests INTO v_requests;

  RETURN v_requests IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION reserve_ai_quota(UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_ai_quota(UUID, INT) TO service_role;
