-- 068: "view as chapter" sessions that end on their own.
--
-- Starting a support session inserted a real advisor membership that was
-- removed only if the admin clicked "stop" while the cookie still existed.
-- An expired cookie left the platform admin inside the chapter with officer
-- access indefinitely. Sessions are now recorded with an expiry, and expired
-- ones are cleaned up by the server. Server-only table. Idempotent.

CREATE TABLE IF NOT EXISTS platform_impersonation_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  membership_id UUID,
  created_membership BOOLEAN NOT NULL DEFAULT false,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_impersonation_sessions_open
  ON platform_impersonation_sessions (expires_at) WHERE ended_at IS NULL;

ALTER TABLE platform_impersonation_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON platform_impersonation_sessions FROM anon, authenticated;

-- Ends sessions (all expired ones, or one admin's sessions when p_admin is
-- given) and removes the membership each one created. Returns how many ended.
CREATE OR REPLACE FUNCTION end_impersonation_sessions(p_admin UUID DEFAULT NULL, p_org UUID DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s RECORD;
  n INT := 0;
BEGIN
  FOR s IN
    SELECT * FROM platform_impersonation_sessions
    WHERE ended_at IS NULL
      AND (
        (p_admin IS NULL AND expires_at <= now())
        OR (p_admin IS NOT NULL AND admin_user_id = p_admin AND (p_org IS NULL OR org_id = p_org))
      )
    FOR UPDATE
  LOOP
    IF s.created_membership AND s.membership_id IS NOT NULL THEN
      DELETE FROM org_members
      WHERE id = s.membership_id AND user_id = s.admin_user_id AND org_id = s.org_id AND role::text = 'advisor';
    END IF;
    UPDATE platform_impersonation_sessions SET ended_at = now() WHERE id = s.id;
    INSERT INTO audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
    VALUES (s.org_id, s.admin_user_id, 'platform_impersonate_stop', 'organizations', s.org_id::text,
            jsonb_build_object('removed_membership', s.created_membership, 'expired', p_admin IS NULL));
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION end_impersonation_sessions(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION end_impersonation_sessions(UUID, UUID) TO service_role;
