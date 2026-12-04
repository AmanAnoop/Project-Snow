-- A per-organization daily cap on texts. Every organization sends through
-- the platform's one Twilio account, so without a cap a single organization
-- (or one stolen officer login) could run up the bill and get the number
-- blocked for everyone.

CREATE TABLE IF NOT EXISTS sms_usage_daily (
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  sent INT NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, day)
);
ALTER TABLE sms_usage_daily ENABLE ROW LEVEL SECURITY;
-- No policies: only the server (service role) reads or writes it.

-- Reserves one text for today. Returns false when the organization has
-- reached p_limit. Atomic, so parallel sends cannot overshoot.
CREATE OR REPLACE FUNCTION reserve_sms_quota(p_org_id UUID, p_limit INT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_day DATE := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  v_sent INT;
BEGIN
  INSERT INTO sms_usage_daily (org_id, day, sent) VALUES (p_org_id, v_day, 0)
  ON CONFLICT (org_id, day) DO NOTHING;

  UPDATE sms_usage_daily
  SET sent = sent + 1
  WHERE org_id = p_org_id AND day = v_day AND sent < p_limit
  RETURNING sent INTO v_sent;

  RETURN v_sent IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION reserve_sms_quota(UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION reserve_sms_quota(UUID, INT) TO service_role;
