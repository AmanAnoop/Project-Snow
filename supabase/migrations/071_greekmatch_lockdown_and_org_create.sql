-- 1. GreekMatch is switched off in the app unless an organization has it
--    enabled, but its tables were still open through the database API to any
--    signed-in account. The same rule now applies in the database.
-- 2. A match could have its user ids rewritten by either party.
-- 3. A match could never be created (the like-back lookup was blocked by the
--    table's own policy). The database now creates it.
-- 4. create_onboarding_org read profiles.email, a column that does not exist.

-- True when the caller is an active member of an organization that has
-- GreekMatch switched on (organizations.settings.platform_modules.greekmatch).
CREATE OR REPLACE FUNCTION greekmatch_enabled_for(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM org_members om
    JOIN organizations o ON o.id = om.org_id
    WHERE om.user_id = p_user_id
      AND om.status::text = 'active'
      AND (o.settings -> 'platform_modules' ->> 'greekmatch') = 'true'
  );
$$;
REVOKE ALL ON FUNCTION greekmatch_enabled_for(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION greekmatch_enabled_for(UUID) TO authenticated, service_role;

-- Profiles: your own row, or other people's only when you are in an enabled
-- organization and have an active profile of your own.
DROP POLICY IF EXISTS "gm_profiles_own" ON greekmatch_profiles;
CREATE POLICY "gm_profiles_own" ON greekmatch_profiles FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND greekmatch_enabled_for(auth.uid()));

CREATE OR REPLACE FUNCTION greekmatch_has_active_profile(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM greekmatch_profiles p
    WHERE p.user_id = p_user_id AND p.is_active = true AND p.paused = false
  );
$$;
REVOKE ALL ON FUNCTION greekmatch_has_active_profile(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION greekmatch_has_active_profile(UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS "gm_profiles_discover" ON greekmatch_profiles;
CREATE POLICY "gm_profiles_discover" ON greekmatch_profiles FOR SELECT
  USING (
    is_active = true
    AND paused = false
    AND user_id <> auth.uid()
    AND greekmatch_enabled_for(auth.uid())
    AND greekmatch_has_active_profile(auth.uid())
    AND NOT EXISTS (
      SELECT 1 FROM greekmatch_blocks b
      WHERE (b.blocker_id = auth.uid() AND b.blocked_id = user_id)
         OR (b.blocker_id = user_id AND b.blocked_id = auth.uid())
    )
  );

-- Interactions: your own actions, and only while the module is on for you.
DROP POLICY IF EXISTS "gm_interactions_own" ON greekmatch_interactions;
CREATE POLICY "gm_interactions_own" ON greekmatch_interactions FOR ALL
  USING (actor_id = auth.uid())
  WITH CHECK (actor_id = auth.uid() AND target_id <> auth.uid() AND greekmatch_enabled_for(auth.uid()));

-- Matches: the two people on a match are fixed for its lifetime.
CREATE OR REPLACE FUNCTION protect_greekmatch_match()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.user_a_id IS DISTINCT FROM OLD.user_a_id
     OR NEW.user_b_id IS DISTINCT FROM OLD.user_b_id
     OR NEW.matched_at IS DISTINCT FROM OLD.matched_at THEN
    RAISE EXCEPTION 'The people on a match cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_protect_greekmatch_match ON greekmatch_matches;
CREATE TRIGGER trg_protect_greekmatch_match
  BEFORE UPDATE ON greekmatch_matches
  FOR EACH ROW EXECUTE FUNCTION protect_greekmatch_match();

DROP POLICY IF EXISTS "gm_matches_update" ON greekmatch_matches;
CREATE POLICY "gm_matches_update" ON greekmatch_matches FOR UPDATE
  USING (user_a_id = auth.uid() OR user_b_id = auth.uid())
  WITH CHECK (user_a_id = auth.uid() OR user_b_id = auth.uid());

-- A match is created here, and only here, when both people have liked each
-- other. Users have no insert policy on greekmatch_matches.
CREATE OR REPLACE FUNCTION greekmatch_create_match_on_like()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.action IN ('like', 'super_like') AND EXISTS (
    SELECT 1 FROM greekmatch_interactions i
    WHERE i.actor_id = NEW.target_id AND i.target_id = NEW.actor_id
      AND i.action IN ('like', 'super_like')
  ) AND NOT EXISTS (
    SELECT 1 FROM greekmatch_blocks b
    WHERE (b.blocker_id = NEW.actor_id AND b.blocked_id = NEW.target_id)
       OR (b.blocker_id = NEW.target_id AND b.blocked_id = NEW.actor_id)
  ) THEN
    INSERT INTO greekmatch_matches (user_a_id, user_b_id)
    VALUES (LEAST(NEW.actor_id, NEW.target_id), GREATEST(NEW.actor_id, NEW.target_id))
    ON CONFLICT (user_a_id, user_b_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_greekmatch_create_match ON greekmatch_interactions;
CREATE TRIGGER trg_greekmatch_create_match
  AFTER INSERT OR UPDATE OF action ON greekmatch_interactions
  FOR EACH ROW EXECUTE FUNCTION greekmatch_create_match_on_like();

-- Organization creation: read the email from the account, not from profiles.
CREATE OR REPLACE FUNCTION create_onboarding_org(
  p_user_id UUID,
  p_name TEXT,
  p_type TEXT,
  p_campus TEXT DEFAULT NULL,
  p_council TEXT DEFAULT NULL,
  p_contact_email TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org organizations%ROWTYPE;
  v_email TEXT;
  v_name TEXT;
BEGIN
  SELECT u.email, NULLIF(pr.full_name, '')
  INTO v_email, v_name
  FROM auth.users u LEFT JOIN profiles pr ON pr.id = u.id
  WHERE u.id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown user';
  END IF;

  INSERT INTO organizations (name, type, campus, council_or_league, contact_email)
  VALUES (p_name, p_type::org_type, p_campus, p_council, p_contact_email)
  RETURNING * INTO v_org;

  INSERT INTO org_members (org_id, user_id, role, status)
  VALUES (v_org.id, p_user_id, 'owner', 'active')
  ON CONFLICT (org_id, user_id) DO UPDATE SET role = 'owner', status = 'active';

  IF NOT EXISTS (SELECT 1 FROM member_profiles mp WHERE mp.org_id = v_org.id AND mp.user_id = p_user_id) THEN
    INSERT INTO member_profiles (org_id, user_id, full_name, email, role, membership_status)
    VALUES (
      v_org.id, p_user_id,
      COALESCE(v_name, split_part(COALESCE(v_email, 'member'), '@', 1)),
      COALESCE(v_email, ''),
      'owner', 'active'
    );
  END IF;

  RETURN jsonb_build_object('id', v_org.id, 'name', v_org.name, 'invite_code', v_org.invite_code);
END;
$$;
REVOKE ALL ON FUNCTION create_onboarding_org(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_onboarding_org(UUID, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
