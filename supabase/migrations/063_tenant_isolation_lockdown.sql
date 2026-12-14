-- ============================================================
-- 063 — Tenant-isolation lockdown
--
-- Patterns follow usebasejump/basejump (MIT): security-definer membership
-- helpers with a pinned search_path, and BEFORE UPDATE triggers that protect
-- privileged columns from end-user sessions. No code was copied.
--
-- Safe to re-run: every statement is idempotent.
-- "End-user session" below means a PostgREST request made with a user or
-- anon JWT. The service role, the SQL editor and migrations are not affected
-- by the triggers.
-- ============================================================

-- ── 1. Membership helpers ────────────────────────────────────
-- is_org_officer() and org_role() ignored membership status, so a removed
-- officer kept officer access. All helpers now require an active membership
-- and pin search_path.

CREATE OR REPLACE FUNCTION is_org_member(p_org_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM org_members
    WHERE org_id = p_org_id
      AND user_id = auth.uid()
      AND status NOT IN ('removed','pending_invite')
  );
$$;

CREATE OR REPLACE FUNCTION org_role(p_org_id UUID)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM org_members
  WHERE org_id = p_org_id
    AND user_id = auth.uid()
    AND status NOT IN ('removed','pending_invite')
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION is_org_officer(p_org_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM org_members
    WHERE org_id = p_org_id
      AND user_id = auth.uid()
      AND status NOT IN ('removed','pending_invite')
      AND role IN ('owner','president','vice_president','treasurer','secretary',
                   'social_chair','recruitment_chair','risk_manager',
                   'philanthropy_chair','alumni_chair','nme_chair',
                   'standards_chair','pr_chair','advisor',
                   'captain','co_captain','coach','travel_coordinator',
                   'equipment_manager','safety_officer')
  );
$$;

-- Roles allowed to manage memberships (matches ADMIN_ROLES in
-- app/api/org/memberships/route.ts).
CREATE OR REPLACE FUNCTION is_org_admin(p_org_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM org_members
    WHERE org_id = p_org_id
      AND user_id = auth.uid()
      AND status NOT IN ('removed','pending_invite')
      AND role IN ('owner','president','advisor')
  );
$$;

-- True when the statement comes from an end-user (or anonymous) API session.
CREATE OR REPLACE FUNCTION is_end_user_session()
RETURNS BOOLEAN LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(auth.role(), '') IN ('authenticated', 'anon');
$$;

-- ── 2. Organizations ─────────────────────────────────────────
-- 054 let every signed-in user read every column of every Greek org,
-- including invite_code and stripe_account_id. The public-privacy branch of
-- the original policy did the same for anonymous visitors.

DROP POLICY IF EXISTS organizations_greek_discovery_select ON organizations;
DROP POLICY IF EXISTS "organizations_member_select" ON organizations;
CREATE POLICY "organizations_member_select" ON organizations FOR SELECT
  USING (is_org_member(id));

DROP POLICY IF EXISTS "organizations_officer_update" ON organizations;
CREATE POLICY "organizations_officer_update" ON organizations FOR UPDATE
  USING (is_org_officer(id))
  WITH CHECK (is_org_officer(id));

-- Columns an end-user session may never change, whatever its role.
CREATE OR REPLACE FUNCTION protect_organization_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_end_user_session() THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.stripe_account_id IS DISTINCT FROM OLD.stripe_account_id
     -- read through jsonb so this still works on a database where the
     -- platform_plan columns (migration 022) were never applied
     OR (to_jsonb(NEW) -> 'platform_plan') IS DISTINCT FROM (to_jsonb(OLD) -> 'platform_plan')
     OR (to_jsonb(NEW) -> 'platform_plan_status') IS DISTINCT FROM (to_jsonb(OLD) -> 'platform_plan_status')
  THEN
    RAISE EXCEPTION 'This organization field can only be changed by the platform'
      USING ERRCODE = '42501';
  END IF;

  -- Platform-owned keys inside the settings blob: suspension and other
  -- platform_* flags, and the Stripe Connect status the payment gate reads.
  IF NEW.settings IS NOT NULL AND jsonb_typeof(NEW.settings) <> 'object' THEN
    RAISE EXCEPTION 'Organization settings must be an object' USING ERRCODE = '42501';
  END IF;
  IF (SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
      FROM jsonb_each(COALESCE(NEW.settings, '{}'::jsonb)) e
      WHERE e.key = 'stripe_connect' OR e.key LIKE 'platform\_%')
     IS DISTINCT FROM
     (SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
      FROM jsonb_each(CASE WHEN jsonb_typeof(OLD.settings) = 'object' THEN OLD.settings ELSE '{}'::jsonb END) e
      WHERE e.key = 'stripe_connect' OR e.key LIKE 'platform\_%')
  THEN
    RAISE EXCEPTION 'These settings can only be changed by the platform'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.join_slug IS DISTINCT FROM OLD.join_slug AND NOT is_org_admin(OLD.id) THEN
    RAISE EXCEPTION 'Only the owner, president or advisor can change the join link'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.invite_code IS DISTINCT FROM OLD.invite_code AND NOT is_org_admin(OLD.id) THEN
    RAISE EXCEPTION 'Only the owner, president or advisor can change the invite code'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_organization_fields ON organizations;
CREATE TRIGGER trg_protect_organization_fields
  BEFORE UPDATE ON organizations
  FOR EACH ROW EXECUTE FUNCTION protect_organization_fields();

-- The recruitment interest page (/join/<slug>) is shared publicly, so it
-- must not use invite_code, which is the credential for becoming a member.
-- join_slug is a separate, non-secret identifier for that page.
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS join_slug TEXT DEFAULT lower(encode(gen_random_bytes(6), 'hex'));
UPDATE organizations SET join_slug = lower(encode(gen_random_bytes(6), 'hex')) WHERE join_slug IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS organizations_join_slug_key ON organizations (join_slug);

-- Public lookup returns display columns only.
DROP FUNCTION IF EXISTS get_public_org_by_join_code(TEXT);
CREATE OR REPLACE FUNCTION get_public_org_by_join_slug(p_slug TEXT)
RETURNS TABLE (
  id UUID, name TEXT, type TEXT, campus TEXT,
  logo_url TEXT, primary_color TEXT, contact_email TEXT
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.name, o.type::text, o.campus, o.logo_url, o.primary_color, o.contact_email
  FROM organizations o
  WHERE p_slug IS NOT NULL
    AND o.join_slug = lower(trim(p_slug))
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION get_public_org_by_join_slug(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_public_org_by_join_slug(TEXT) TO anon, authenticated, service_role;

-- ── 3. Org members ───────────────────────────────────────────
-- Any of 20 officer roles could update any membership row (including their
-- own role) and insert rows for arbitrary users. Memberships are created by
-- the server only (onboarding, invites); updates are limited to admins, plus
-- a member leaving.

DROP POLICY IF EXISTS "org_members_officer_insert" ON org_members;
DROP POLICY IF EXISTS "org_members_officer_update" ON org_members;
DROP POLICY IF EXISTS "org_members_admin_update" ON org_members;
CREATE POLICY "org_members_admin_update" ON org_members FOR UPDATE
  USING (is_org_admin(org_id))
  WITH CHECK (is_org_admin(org_id));

DROP POLICY IF EXISTS "org_members_self_leave" ON org_members;
CREATE POLICY "org_members_self_leave" ON org_members FOR UPDATE
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid() AND status = 'removed');

CREATE OR REPLACE FUNCTION protect_org_member_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_caller_role TEXT;
  v_other_owners INT;
BEGIN
  -- A removed membership never keeps an officer role, whoever removes it.
  IF NEW.status = 'removed' THEN
    NEW.role := 'general_member';
  END IF;

  IF NOT is_end_user_session() THEN
    RETURN NEW;
  END IF;

  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Memberships cannot be moved between organizations or users'
      USING ERRCODE = '42501';
  END IF;

  -- The last active owner can be neither removed nor demoted.
  IF OLD.role = 'owner' AND OLD.status NOT IN ('removed', 'pending_invite')
     AND (NEW.role <> 'owner' OR NEW.status IN ('removed', 'pending_invite')) THEN
    SELECT count(*) INTO v_other_owners
    FROM org_members
    WHERE org_id = OLD.org_id AND role = 'owner'
      AND status NOT IN ('removed', 'pending_invite') AND id <> OLD.id;
    IF v_other_owners = 0 THEN
      RAISE EXCEPTION 'An organization must keep at least one owner'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- A member acting on their own row may only leave.
  IF OLD.user_id = auth.uid() THEN
    IF NEW.role IS DISTINCT FROM OLD.role AND NEW.status <> 'removed' THEN
      RAISE EXCEPTION 'You cannot change your own role' USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'removed' THEN
      RAISE EXCEPTION 'You cannot change your own membership status' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Acting on someone else: only an owner may create, demote or remove an owner.
  v_caller_role := org_role(OLD.org_id);
  IF (OLD.role = 'owner' OR NEW.role = 'owner') AND v_caller_role IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only an owner can grant or change the owner role'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_org_member_fields ON org_members;
CREATE TRIGGER trg_protect_org_member_fields
  BEFORE UPDATE ON org_members
  FOR EACH ROW EXECUTE FUNCTION protect_org_member_fields();

-- Existing removed rows may still carry an officer role.
UPDATE org_members SET role = 'general_member'
WHERE status = 'removed' AND role <> 'general_member';

-- ── 4. Member profiles ───────────────────────────────────────
-- "member_profiles_own_update" let a member rewrite any column of their own
-- row, including org_id (joining another chapter's roster) and role.

CREATE OR REPLACE FUNCTION protect_member_profile_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_end_user_session() THEN
    RETURN NEW;
  END IF;

  IF NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'A member profile cannot be moved to another organization'
      USING ERRCODE = '42501';
  END IF;

  IF is_org_officer(OLD.org_id) THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.membership_status IS DISTINCT FROM OLD.membership_status
     OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.attendance_rate IS DISTINCT FROM OLD.attendance_rate
     OR NEW.forms_completed IS DISTINCT FROM OLD.forms_completed
     OR NEW.forms_required IS DISTINCT FROM OLD.forms_required
     OR NEW.notes IS DISTINCT FROM OLD.notes
  THEN
    RAISE EXCEPTION 'Only an officer can change this field' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_member_profile_fields ON member_profiles;
CREATE TRIGGER trg_protect_member_profile_fields
  BEFORE UPDATE ON member_profiles
  FOR EACH ROW EXECUTE FUNCTION protect_member_profile_fields();

-- A roster row may only be linked to a user who belongs to that organization
-- (or to nobody yet, for invited members).
CREATE OR REPLACE FUNCTION check_member_profile_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_end_user_session() OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM org_members
    WHERE org_id = NEW.org_id AND user_id = NEW.user_id AND status <> 'removed'
  ) THEN
    RAISE EXCEPTION 'A roster entry can only be linked to a user in this organization'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_member_profile_user ON member_profiles;
CREATE TRIGGER trg_check_member_profile_user
  BEFORE INSERT OR UPDATE ON member_profiles
  FOR EACH ROW EXECUTE FUNCTION check_member_profile_user();

-- 002 added a second own-row policy with no membership check; policies are
-- OR-ed, so it has to go for the tightened one below to mean anything.
DROP POLICY IF EXISTS "member_profiles_self_edit" ON member_profiles;

DROP POLICY IF EXISTS "member_profiles_officer_write" ON member_profiles;
CREATE POLICY "member_profiles_officer_write" ON member_profiles FOR ALL
  USING (is_org_officer(org_id))
  WITH CHECK (is_org_officer(org_id));

DROP POLICY IF EXISTS "member_profiles_own_update" ON member_profiles;
CREATE POLICY "member_profiles_own_update" ON member_profiles FOR UPDATE
  USING (user_id = auth.uid() AND is_org_member(org_id))
  WITH CHECK (user_id = auth.uid() AND is_org_member(org_id));

-- ── 5. Tables that never had RLS enabled ─────────────────────
ALTER TABLE nme_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE big_little_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE sports_equipment_assignments ENABLE ROW LEVEL SECURITY;
-- stripe_webhook_events (migration 034) gets no policies: service role only.
-- Guarded because 034 is known to have failed partway on some databases.
DO $$
BEGIN
  IF to_regclass('public.stripe_webhook_events') IS NOT NULL THEN
    ALTER TABLE stripe_webhook_events ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;

-- nme_progress has own-row policies from 017 that never checked org_id.
DROP POLICY IF EXISTS "nme_progress_member_upsert" ON nme_progress;
CREATE POLICY "nme_progress_member_upsert" ON nme_progress FOR INSERT
  WITH CHECK (
    is_org_member(org_id)
    AND member_id IN (
      SELECT mp.id FROM member_profiles mp
      WHERE mp.user_id = auth.uid() AND mp.org_id = nme_progress.org_id
    )
  );
DROP POLICY IF EXISTS "nme_progress_member_update" ON nme_progress;
CREATE POLICY "nme_progress_member_update" ON nme_progress FOR UPDATE
  USING (
    is_org_member(org_id)
    AND member_id IN (
      SELECT mp.id FROM member_profiles mp
      WHERE mp.user_id = auth.uid() AND mp.org_id = nme_progress.org_id
    )
  )
  WITH CHECK (
    is_org_member(org_id)
    AND member_id IN (
      SELECT mp.id FROM member_profiles mp
      WHERE mp.user_id = auth.uid() AND mp.org_id = nme_progress.org_id
    )
  );
DROP POLICY IF EXISTS "nme_progress_officer_all" ON nme_progress;
CREATE POLICY "nme_progress_officer_all" ON nme_progress FOR ALL
  USING (is_org_officer(org_id))
  WITH CHECK (is_org_officer(org_id));
DROP POLICY IF EXISTS "nme_progress_member_select" ON nme_progress;
CREATE POLICY "nme_progress_member_select" ON nme_progress FOR SELECT
  USING (is_org_member(org_id));

DROP POLICY IF EXISTS "big_little_member_select" ON big_little_matches;
CREATE POLICY "big_little_member_select" ON big_little_matches FOR SELECT
  USING (
    is_org_officer(org_id)
    OR (is_org_member(org_id) AND status = 'revealed')
  );
DROP POLICY IF EXISTS "big_little_officer_write" ON big_little_matches;
CREATE POLICY "big_little_officer_write" ON big_little_matches FOR ALL
  USING (is_org_officer(org_id))
  WITH CHECK (is_org_officer(org_id));

DROP POLICY IF EXISTS "equipment_assignments_member_select" ON sports_equipment_assignments;
CREATE POLICY "equipment_assignments_member_select" ON sports_equipment_assignments FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM sports_equipment e
      WHERE e.id = sports_equipment_assignments.equipment_id AND is_org_member(e.org_id)
    )
  );
DROP POLICY IF EXISTS "equipment_assignments_officer_write" ON sports_equipment_assignments;
CREATE POLICY "equipment_assignments_officer_write" ON sports_equipment_assignments FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM sports_equipment e
      WHERE e.id = sports_equipment_assignments.equipment_id AND is_org_officer(e.org_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM sports_equipment e
      WHERE e.id = sports_equipment_assignments.equipment_id AND is_org_officer(e.org_id)
    )
  );

-- ── 6. Events ────────────────────────────────────────────────
-- The old policy let anyone holding the public key list every chapter's
-- upcoming non-private events with all columns. Share links (/p/<id>) keep
-- working through a single-event function that returns display columns.

DROP POLICY IF EXISTS "events_member_select" ON events;
CREATE POLICY "events_member_select" ON events FOR SELECT
  USING (is_org_member(org_id));

DROP POLICY IF EXISTS "events_officer_write" ON events;
CREATE POLICY "events_officer_write" ON events FOR ALL
  USING (is_org_officer(org_id))
  WITH CHECK (is_org_officer(org_id));

CREATE OR REPLACE FUNCTION get_public_event(p_event_id UUID)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', e.id,
    'title', e.title,
    'type', e.type,
    'description', e.description,
    'location', e.location,
    'address', e.address,
    'starts_at', e.starts_at,
    'ends_at', e.ends_at,
    'cover_image_url', e.cover_image_url,
    'theme', e.theme,
    'dress_code', e.dress_code,
    'playlist_url', e.playlist_url,
    'rsvp_enabled', e.rsvp_enabled,
    'alcohol', e.alcohol,
    'organizations', jsonb_build_object(
      'name', o.name, 'logo_url', o.logo_url, 'primary_color', o.primary_color
    ),
    'going_count', (
      SELECT count(*) FROM event_rsvps r WHERE r.event_id = e.id AND r.status = 'going'
    )
  )
  FROM events e
  JOIN organizations o ON o.id = e.org_id
  WHERE e.id = p_event_id
    AND e.is_private = false
    AND e.status NOT IN ('draft', 'cancelled');
$$;
REVOKE ALL ON FUNCTION get_public_event(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_public_event(UUID) TO anon, authenticated, service_role;

-- ── 7. Audit logs ────────────────────────────────────────────
-- INSERT was WITH CHECK (true): anyone could forge entries for any org.
DROP POLICY IF EXISTS "audit_logs_insert" ON audit_logs;
CREATE POLICY "audit_logs_insert" ON audit_logs FOR INSERT
  WITH CHECK (
    actor_id = auth.uid()
    AND (org_id IS NULL OR is_org_member(org_id))
  );

-- ── 8. Security-definer functions callable by anyone ─────────
-- The notify helpers are used by triggers, so they stay executable but
-- refuse direct calls from an API session. Links must be in-app paths.

CREATE OR REPLACE FUNCTION notify_org_officers(
  p_org_id UUID,
  p_type TEXT,
  p_title TEXT,
  p_body TEXT,
  p_link TEXT
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF pg_trigger_depth() = 0 AND is_end_user_session() THEN
    RAISE EXCEPTION 'notify_org_officers cannot be called directly' USING ERRCODE = '42501';
  END IF;

  INSERT INTO notifications (user_id, org_id, type, title, body, link)
  SELECT om.user_id, p_org_id, p_type, p_title, p_body, p_link
  FROM org_members om
  WHERE om.org_id = p_org_id
    AND om.status NOT IN ('removed','pending_invite')
    AND om.role IN ('owner','president','vice_president','treasurer','secretary',
                    'social_chair','recruitment_chair','risk_manager',
                    'philanthropy_chair','alumni_chair','nme_chair',
                    'standards_chair','pr_chair','advisor',
                    'captain','co_captain','coach','travel_coordinator',
                    'equipment_manager','safety_officer');
END;
$$;

CREATE OR REPLACE FUNCTION notify_member_user(
  p_member_id UUID,
  p_org_id UUID,
  p_type TEXT,
  p_title TEXT,
  p_body TEXT,
  p_link TEXT
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user_id UUID;
BEGIN
  IF pg_trigger_depth() = 0 AND is_end_user_session() THEN
    RAISE EXCEPTION 'notify_member_user cannot be called directly' USING ERRCODE = '42501';
  END IF;

  SELECT user_id INTO v_user_id FROM member_profiles WHERE id = p_member_id;
  IF v_user_id IS NOT NULL THEN
    INSERT INTO notifications (user_id, org_id, type, title, body, link)
    VALUES (v_user_id, p_org_id, p_type, p_title, p_body, p_link);
  END IF;
END;
$$;

-- Notification links must be in-app relative paths (blocks javascript: and
-- external URLs).
-- Legacy rows are cleaned first: a NOT VALID constraint is still enforced
-- when an old row is updated (e.g. "mark all read").
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_link_relative;
UPDATE notifications SET link = NULL WHERE link IS NOT NULL AND link !~ '^/[^/\\]';
ALTER TABLE notifications ADD CONSTRAINT notifications_link_relative
  CHECK (link IS NULL OR link ~ '^/[^/\\]') NOT VALID;

-- Onboarding RPCs take the user id as a parameter, so only the server may
-- call them.
DO $$
DECLARE
  v_fn regprocedure;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('create_onboarding_org', 'join_org_by_invite_code')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_fn);
  END LOOP;
END $$;

-- Joining by invite code: the 015 version read a column that does not exist
-- (profiles.email), so it always failed and the API fell back to an upsert
-- that re-activated removed members. This version never touches an existing
-- membership and refuses a removed one; an admin has to re-add that person.
CREATE OR REPLACE FUNCTION join_org_by_invite_code(
  p_user_id UUID,
  p_invite_code TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org organizations%ROWTYPE;
  v_status TEXT;
BEGIN
  SELECT * INTO v_org FROM organizations
  WHERE p_invite_code IS NOT NULL
    AND upper(invite_code) = upper(trim(p_invite_code))
  LIMIT 1;

  IF v_org.id IS NULL THEN
    RAISE EXCEPTION 'Invalid invite code';
  END IF;

  SELECT status::text INTO v_status FROM org_members
  WHERE org_id = v_org.id AND user_id = p_user_id;

  IF v_status = 'removed' THEN
    RAISE EXCEPTION 'membership_removed' USING ERRCODE = 'P0001';
  END IF;

  IF v_status IS NULL THEN
    INSERT INTO org_members (org_id, user_id, role, status)
    VALUES (v_org.id, p_user_id, 'general_member', 'active');
  END IF;

  INSERT INTO member_profiles (org_id, user_id, full_name, email, role, membership_status)
  SELECT v_org.id, u.id,
         COALESCE(NULLIF(pr.full_name, ''), split_part(COALESCE(u.email, 'member@local'), '@', 1)),
         COALESCE(u.email, 'member@local'), 'general_member', 'active'
  FROM auth.users u
  LEFT JOIN profiles pr ON pr.id = u.id
  WHERE u.id = p_user_id
    AND NOT EXISTS (SELECT 1 FROM member_profiles mp WHERE mp.org_id = v_org.id AND mp.user_id = p_user_id);

  RETURN jsonb_build_object('id', v_org.id, 'name', v_org.name, 'type', v_org.type);
END;
$$;
REVOKE ALL ON FUNCTION join_org_by_invite_code(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION join_org_by_invite_code(UUID, TEXT) TO service_role;

-- Finance helpers excluded only 'removed'; bring them in line with the
-- membership helpers above.
CREATE OR REPLACE FUNCTION is_org_finance_officer(oid UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM org_members
    WHERE org_id = oid
      AND user_id = auth.uid()
      AND status NOT IN ('removed','pending_invite')
      AND role IN ('owner', 'president', 'vice_president', 'treasurer')
  );
$$;

CREATE OR REPLACE FUNCTION is_org_budget_editor(p_org_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM org_members
    WHERE org_id = p_org_id
      AND user_id = auth.uid()
      AND status NOT IN ('removed','pending_invite')
      AND role IN (
        'owner', 'president', 'vice_president', 'treasurer',
        'captain', 'co_captain', 'coach', 'travel_coordinator'
      )
  );
$$;

-- ── 9. Storage ───────────────────────────────────────────────
-- photos / documents / receipts were readable (photos also writable) by any
-- authenticated user of any organization. Objects are now scoped to the
-- organization id in their path:
--   <org_id>/...                 (most uploads)
--   travel/<org_id>/...          (trip documents)
--   event-covers/<org_id>/...    (event covers)
--   greekmatch/<user_id>/...     (owner only)

CREATE OR REPLACE FUNCTION storage_object_org_id(p_name TEXT)
RETURNS UUID LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  v_parts TEXT[] := string_to_array(p_name, '/');
  v_candidate TEXT;
BEGIN
  IF v_parts[1] IN ('travel', 'event-covers') THEN
    v_candidate := v_parts[2];
  ELSE
    v_candidate := v_parts[1];
  END IF;
  RETURN v_candidate::uuid;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION can_access_storage_object(p_bucket TEXT, p_name TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    p_bucket IN ('photos', 'documents', 'receipts')
    AND (
      is_org_member(storage_object_org_id(p_name))
      OR (
        p_bucket = 'photos'
        AND split_part(p_name, '/', 1) = 'greekmatch'
        AND split_part(p_name, '/', 2) = auth.uid()::text
      )
    );
$$;

DROP FUNCTION IF EXISTS can_manage_storage_object(TEXT, TEXT, UUID);
CREATE OR REPLACE FUNCTION can_manage_storage_object(p_bucket TEXT, p_name TEXT, p_owner TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    can_access_storage_object(p_bucket, p_name)
    AND (p_owner = auth.uid()::text OR is_org_officer(storage_object_org_id(p_name)));
$$;

DROP POLICY IF EXISTS "photos_auth_upload" ON storage.objects;
DROP POLICY IF EXISTS "photos_auth_read" ON storage.objects;
DROP POLICY IF EXISTS "photos_auth_update" ON storage.objects;
DROP POLICY IF EXISTS "photos_auth_delete" ON storage.objects;
DROP POLICY IF EXISTS "documents_auth_read" ON storage.objects;
DROP POLICY IF EXISTS "documents_auth_upload" ON storage.objects;
DROP POLICY IF EXISTS "documents_auth_delete" ON storage.objects;
DROP POLICY IF EXISTS "receipts_auth_read" ON storage.objects;
DROP POLICY IF EXISTS "receipts_auth_upload" ON storage.objects;

DROP POLICY IF EXISTS "org_files_select" ON storage.objects;
CREATE POLICY "org_files_select" ON storage.objects FOR SELECT TO authenticated
  USING (can_access_storage_object(bucket_id, name));

DROP POLICY IF EXISTS "org_files_insert" ON storage.objects;
CREATE POLICY "org_files_insert" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (can_access_storage_object(bucket_id, name));

DROP POLICY IF EXISTS "org_files_update" ON storage.objects;
CREATE POLICY "org_files_update" ON storage.objects FOR UPDATE TO authenticated
  USING (can_manage_storage_object(bucket_id, name, COALESCE(owner::text, owner_id)))
  WITH CHECK (can_manage_storage_object(bucket_id, name, COALESCE(owner::text, owner_id)));

DROP POLICY IF EXISTS "org_files_delete" ON storage.objects;
CREATE POLICY "org_files_delete" ON storage.objects FOR DELETE TO authenticated
  USING (can_manage_storage_object(bucket_id, name, COALESCE(owner::text, owner_id)));
