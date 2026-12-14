-- 067: one opt-out list for every text the platform sends.
--
-- STOP only flagged recruitment leads; members, parents and alumni who
-- replied STOP kept receiving texts. Opt-outs are now stored by phone number
-- and checked inside the single send function. Server-only table. Idempotent.

CREATE TABLE IF NOT EXISTS sms_opt_outs (
  phone TEXT PRIMARY KEY,            -- E.164, e.g. +15551234567
  opted_out_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source TEXT NOT NULL DEFAULT 'stop_reply'
);

ALTER TABLE sms_opt_outs ENABLE ROW LEVEL SECURITY;
-- No policies: only the service role reads or writes this table.
REVOKE ALL ON sms_opt_outs FROM anon, authenticated;

-- Carry over recruits who already opted out.
INSERT INTO sms_opt_outs (phone, opted_out_at, source)
SELECT DISTINCT ON (norm) norm, COALESCE(opted_out_at, now()), 'pnm_lead'
FROM (
  SELECT
    CASE
      WHEN regexp_replace(phone, '\D', '', 'g') ~ '^\d{10}$' THEN '+1' || regexp_replace(phone, '\D', '', 'g')
      WHEN regexp_replace(phone, '\D', '', 'g') ~ '^1\d{10}$' THEN '+' || regexp_replace(phone, '\D', '', 'g')
      WHEN phone ~ '^\+\d{8,15}$' THEN phone
    END AS norm,
    opted_out_at
  FROM pnm_leads
  WHERE opted_out = true AND phone IS NOT NULL
) x
WHERE norm IS NOT NULL
ON CONFLICT (phone) DO NOTHING;
