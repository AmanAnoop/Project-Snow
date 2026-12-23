-- 213: Join night links, and joining as a general member only.
--
-- A join night link is a QR code an officer puts on a screen. Whoever scans it
-- signs in (Google or email) and joins as a general member:
--   * if their verified email matches an unclaimed roster entry, they take it
--     over and are in straight away;
--   * otherwise a roster officer is asked to approve them.
-- Each link has an expiry and an off switch. Nothing here ever gives an
-- officer role: seats come only from officer invites (migration 214).
--
-- Also changes join_org_by_invite_code so a roster entry's role is no longer
-- handed out on join (everyone joins as a general member) and removed roster
-- entries are never claimed.
--
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public.org_join_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE DEFAULT encode(extensions.gen_random_bytes(18), 'hex'),
  label text,
  expires_at timestamptz NOT NULL,
  disabled_at timestamptz,
  disabled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  joined_count int NOT NULL DEFAULT 0,
  requested_count int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_org_join_links_org ON public.org_join_links (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_org_join_links_created_by ON public.org_join_links (created_by);
CREATE INDEX IF NOT EXISTS idx_org_join_links_disabled_by ON public.org_join_links (disabled_by);

CREATE TABLE IF NOT EXISTS public.org_join_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  link_id uuid REFERENCES public.org_join_links(id) ON DELETE SET NULL,
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  member_id uuid REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_join_requests_pending
  ON public.org_join_requests (org_id, user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_org_join_requests_org ON public.org_join_requests (org_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_org_join_requests_user ON public.org_join_requests (user_id);
CREATE INDEX IF NOT EXISTS idx_org_join_requests_link ON public.org_join_requests (link_id);
CREATE INDEX IF NOT EXISTS idx_org_join_requests_member ON public.org_join_requests (member_id);
CREATE INDEX IF NOT EXISTS idx_org_join_requests_decided_by ON public.org_join_requests (decided_by);

ALTER TABLE public.org_join_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_join_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_join_links_editor_select ON public.org_join_links;
CREATE POLICY org_join_links_editor_select ON public.org_join_links
  FOR SELECT TO authenticated USING (public.is_roster_editor(org_id));

DROP POLICY IF EXISTS org_join_requests_select ON public.org_join_requests;
CREATE POLICY org_join_requests_select ON public.org_join_requests
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_roster_editor(org_id));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.org_join_links FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.org_join_requests FROM anon, authenticated;
-- The token is the secret: only roster editors read links, and through the row
-- rule above. Nobody else can list them.

-- Lets a trusted function act as the system for the rest of a step, past the
-- guards meant for people editing rows directly ("you cannot change your own
-- role", "only an officer can link a roster entry"). Returns the claims to put
-- back with _restore_claims. Internal only.
CREATE OR REPLACE FUNCTION public._begin_system_claims()
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_claims text := current_setting('request.jwt.claims', true);
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_set(coalesce(nullif(v_claims, ''), '{}')::jsonb, '{role}', '"service_role"')::text,
    true
  );
  RETURN coalesce(v_claims, '');
END;
$$;
CREATE OR REPLACE FUNCTION public._restore_claims(p_claims text)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  SELECT set_config('request.jwt.claims', coalesce(p_claims, ''), true);
$$;
REVOKE ALL ON FUNCTION public._begin_system_claims() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._restore_claims(text) FROM PUBLIC, anon, authenticated;

-- Sets a membership's role and status on behalf of the system. Internal:
-- callers check access.
CREATE OR REPLACE FUNCTION public._set_membership(
  p_org_id uuid,
  p_user_id uuid,
  p_role text,
  p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claims text := public._begin_system_claims();
BEGIN
  UPDATE public.org_members
     SET role = coalesce(p_role, role),
         status = coalesce(p_status::public.member_status, status)
   WHERE org_id = p_org_id AND user_id = p_user_id;
  PERFORM public._restore_claims(v_claims);
END;
$$;
REVOKE ALL ON FUNCTION public._set_membership(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- Makes the caller a general member of p_org_id, taking over p_member_id (an
-- unclaimed roster entry) or creating one. Internal: callers check access.
CREATE OR REPLACE FUNCTION public._join_as_general_member(
  p_org_id uuid,
  p_user_id uuid,
  p_member_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text;
  v_name text;
  v_member uuid;
  v_status text;
  v_claims text;
BEGIN
  SELECT status::text INTO v_status FROM public.org_members
  WHERE org_id = p_org_id AND user_id = p_user_id;
  IF v_status = 'removed' THEN
    RAISE EXCEPTION 'membership_removed' USING ERRCODE = 'P0001';
  END IF;

  v_claims := public._begin_system_claims();

  SELECT lower(u.email), nullif(btrim(pr.full_name), '')
    INTO v_email, v_name
  FROM auth.users u LEFT JOIN public.profiles pr ON pr.id = u.id
  WHERE u.id = p_user_id;

  IF v_status IS NULL THEN
    INSERT INTO public.org_members (org_id, user_id, role, status)
    VALUES (p_org_id, p_user_id, 'general_member', 'active');
  ELSIF v_status = 'pending_invite' THEN
    -- An old-style invite: joining makes them an active general member. Any
    -- role on the invite is not handed out; seats come from officer invites.
    PERFORM public._set_membership(p_org_id, p_user_id, 'general_member', 'active');
  END IF;

  SELECT id INTO v_member FROM public.member_profiles
  WHERE org_id = p_org_id AND user_id = p_user_id LIMIT 1;
  IF v_member IS NOT NULL THEN
    PERFORM public._restore_claims(v_claims);
    RETURN v_member;
  END IF;

  IF p_member_id IS NOT NULL THEN
    UPDATE public.member_profiles mp
       SET user_id = p_user_id,
           membership_status = CASE WHEN mp.membership_status::text = 'pending_invite'
                                    THEN 'active' ELSE mp.membership_status END,
           role = 'general_member',
           full_name = CASE
             WHEN v_name IS NOT NULL AND mp.full_name = split_part(mp.email, '@', 1) THEN v_name
             ELSE mp.full_name
           END
     WHERE mp.id = p_member_id AND mp.org_id = p_org_id AND mp.user_id IS NULL
       AND mp.membership_status::text <> 'removed'
    RETURNING mp.id INTO v_member;
  END IF;

  IF v_member IS NULL THEN
    INSERT INTO public.member_profiles (org_id, user_id, full_name, email, role, membership_status)
    VALUES (
      p_org_id, p_user_id,
      coalesce(v_name, split_part(coalesce(v_email, 'member@local'), '@', 1)),
      coalesce(v_email, 'member@local'), 'general_member', 'active'
    )
    RETURNING id INTO v_member;
  END IF;

  PERFORM public._restore_claims(v_claims);
  RETURN v_member;
END;
$$;
REVOKE ALL ON FUNCTION public._join_as_general_member(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Officer: start a join night link. Days between 1 hour and 14 days.
CREATE OR REPLACE FUNCTION public.create_join_link(
  p_org_id uuid,
  p_hours int DEFAULT 6,
  p_label text DEFAULT NULL
)
RETURNS public.org_join_links
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_link public.org_join_links%ROWTYPE;
BEGIN
  IF NOT public.is_roster_editor(p_org_id) THEN
    RAISE EXCEPTION 'Only officers who manage the roster can start a join night'
      USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.org_join_links (org_id, label, expires_at, created_by)
  VALUES (
    p_org_id,
    nullif(left(btrim(coalesce(p_label, '')), 80), ''),
    now() + make_interval(hours => least(greatest(coalesce(p_hours, 6), 1), 336)),
    (SELECT auth.uid())
  )
  RETURNING * INTO v_link;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (p_org_id, (SELECT auth.uid()), 'join_link_created', 'org_join_links', v_link.id::text,
          jsonb_build_object('expires_at', v_link.expires_at));
  RETURN v_link;
END;
$$;

-- Officer: the off switch.
CREATE OR REPLACE FUNCTION public.disable_join_link(p_link_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.org_join_links WHERE id = p_link_id;
  IF v_org IS NULL OR NOT public.is_roster_editor(v_org) THEN
    RAISE EXCEPTION 'Link not found' USING ERRCODE = '42501';
  END IF;
  UPDATE public.org_join_links
     SET disabled_at = coalesce(disabled_at, now()),
         disabled_by = coalesce(disabled_by, (SELECT auth.uid()))
   WHERE id = p_link_id;
  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id)
  VALUES (v_org, (SELECT auth.uid()), 'join_link_disabled', 'org_join_links', p_link_id::text);
END;
$$;

-- Anyone holding the link: what chapter it is for, and whether it still works.
-- Shows nothing about members.
CREATE OR REPLACE FUNCTION public.join_link_preview(p_token text)
RETURNS TABLE (
  org_id uuid,
  org_name text,
  org_type text,
  logo_url text,
  primary_color text,
  state text,
  expires_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT o.id, o.name, o.type::text, o.logo_url, o.primary_color,
         CASE
           WHEN l.disabled_at IS NOT NULL THEN 'off'
           WHEN l.expires_at <= now() THEN 'expired'
           ELSE 'open'
         END,
         l.expires_at
  FROM public.org_join_links l
  JOIN public.organizations o ON o.id = l.org_id
  WHERE p_token IS NOT NULL AND l.token = btrim(p_token)
  LIMIT 1;
$$;

-- Signed-in person: join through a join night link.
-- Returns { org_id, org_type, outcome } where outcome is
-- joined | already_member | pending.
CREATE OR REPLACE FUNCTION public.join_org_by_link(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_link public.org_join_links%ROWTYPE;
  v_org_type text;
  v_status text;
  v_email text;
  v_confirmed boolean;
  v_name text;
  v_match uuid;
  v_matches int;
  v_request uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_link FROM public.org_join_links WHERE token = btrim(coalesce(p_token, '')) FOR UPDATE;
  IF v_link.id IS NULL THEN
    RAISE EXCEPTION 'join_link_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF v_link.disabled_at IS NOT NULL THEN
    RAISE EXCEPTION 'join_link_off' USING ERRCODE = 'P0001';
  END IF;
  IF v_link.expires_at <= now() THEN
    RAISE EXCEPTION 'join_link_expired' USING ERRCODE = 'P0001';
  END IF;

  SELECT type::text INTO v_org_type FROM public.organizations WHERE id = v_link.org_id;

  SELECT status::text INTO v_status FROM public.org_members
  WHERE org_id = v_link.org_id AND user_id = v_uid;
  IF v_status = 'removed' THEN
    RAISE EXCEPTION 'membership_removed' USING ERRCODE = 'P0001';
  END IF;
  IF v_status IS NOT NULL AND v_status <> 'pending_invite' THEN
    RETURN jsonb_build_object('org_id', v_link.org_id, 'org_type', v_org_type, 'outcome', 'already_member');
  END IF;

  SELECT lower(u.email), u.email_confirmed_at IS NOT NULL, nullif(btrim(pr.full_name), '')
    INTO v_email, v_confirmed, v_name
  FROM auth.users u LEFT JOIN public.profiles pr ON pr.id = u.id
  WHERE u.id = v_uid;

  -- A verified email that matches exactly one unclaimed roster entry.
  IF v_confirmed AND v_email IS NOT NULL THEN
    SELECT count(*), min(mp.id::text)::uuid INTO v_matches, v_match
    FROM public.member_profiles mp
    WHERE mp.org_id = v_link.org_id AND mp.user_id IS NULL
      AND lower(mp.email) = v_email
      AND mp.membership_status::text <> 'removed';
    IF v_matches = 1 THEN
      PERFORM public._join_as_general_member(v_link.org_id, v_uid, v_match);
      UPDATE public.org_join_links SET joined_count = joined_count + 1 WHERE id = v_link.id;
      RETURN jsonb_build_object('org_id', v_link.org_id, 'org_type', v_org_type, 'outcome', 'joined');
    END IF;
  END IF;

  -- No single match: an officer decides.
  SELECT id INTO v_request FROM public.org_join_requests
  WHERE org_id = v_link.org_id AND user_id = v_uid AND status = 'pending';
  IF v_request IS NULL THEN
    INSERT INTO public.org_join_requests (org_id, user_id, link_id, full_name, email)
    VALUES (v_link.org_id, v_uid, v_link.id, coalesce(v_name, ''), coalesce(v_email, ''))
    RETURNING id INTO v_request;
    UPDATE public.org_join_links SET requested_count = requested_count + 1 WHERE id = v_link.id;

    -- One in-app heads-up per roster officer. No text or email.
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    SELECT om.user_id, v_link.org_id, 'general',
           'Someone asked to join',
           left(coalesce(v_name, 'A new person') || ' signed in at join night but is not on the roster yet. Check that they belong.', 500),
           '/roster/join-night'
    FROM public.org_members om
    WHERE om.org_id = v_link.org_id
      AND om.status::text NOT IN ('removed', 'pending_invite')
      AND om.role IN ('owner', 'president', 'vice_president', 'secretary', 'captain', 'co_captain', 'coach');
  END IF;

  RETURN jsonb_build_object('org_id', v_link.org_id, 'org_type', v_org_type, 'outcome', 'pending');
END;
$$;

-- Roster officer: approve (optionally onto an existing unclaimed roster entry)
-- or decline a join request.
CREATE OR REPLACE FUNCTION public.decide_join_request(
  p_request_id uuid,
  p_approve boolean,
  p_member_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req public.org_join_requests%ROWTYPE;
  v_member uuid;
  v_org_name text;
BEGIN
  SELECT * INTO v_req FROM public.org_join_requests WHERE id = p_request_id FOR UPDATE;
  IF v_req.id IS NULL OR NOT public.is_roster_editor(v_req.org_id) THEN
    RAISE EXCEPTION 'Request not found' USING ERRCODE = '42501';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'request_already_decided' USING ERRCODE = 'P0001';
  END IF;

  SELECT name INTO v_org_name FROM public.organizations WHERE id = v_req.org_id;

  IF p_approve THEN
    IF p_member_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.member_profiles mp
      WHERE mp.id = p_member_id AND mp.org_id = v_req.org_id
        AND mp.user_id IS NULL AND mp.membership_status::text <> 'removed'
    ) THEN
      RAISE EXCEPTION 'roster_entry_taken' USING ERRCODE = 'P0001';
    END IF;
    v_member := public._join_as_general_member(v_req.org_id, v_req.user_id, p_member_id);
    UPDATE public.org_join_requests
       SET status = 'approved', member_id = v_member,
           decided_by = (SELECT auth.uid()), decided_at = now()
     WHERE id = v_req.id;
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (v_req.user_id, v_req.org_id, 'general',
            left('You''re in ' || coalesce(v_org_name, 'the chapter'), 200),
            'An officer approved you. Welcome!', '/dashboard');
  ELSE
    UPDATE public.org_join_requests
       SET status = 'declined', decided_by = (SELECT auth.uid()), decided_at = now()
     WHERE id = v_req.id;
  END IF;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (v_req.org_id, (SELECT auth.uid()),
          CASE WHEN p_approve THEN 'join_request_approved' ELSE 'join_request_declined' END,
          'org_join_requests', v_req.id::text,
          jsonb_build_object('member_id', v_member));

  RETURN jsonb_build_object('status', CASE WHEN p_approve THEN 'approved' ELSE 'declined' END, 'member_id', v_member);
END;
$$;

REVOKE ALL ON FUNCTION public.create_join_link(uuid, int, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.disable_join_link(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_org_by_link(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decide_join_request(uuid, boolean, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_link_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_join_link(uuid, int, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.disable_join_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_org_by_link(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decide_join_request(uuid, boolean, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_link_preview(text) TO anon, authenticated;

-- Invite-code joins: everyone joins as a general member, and removed roster
-- entries are never claimed. Same signature and return shape as before.
CREATE OR REPLACE FUNCTION public.join_org_by_invite_code(p_user_id uuid, p_invite_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org public.organizations%ROWTYPE;
  v_email text;
  v_invited uuid;
BEGIN
  -- A signed-in person may only join as themselves; the server may join anyone.
  IF current_setting('role', true) IN ('authenticated', 'anon')
     AND p_user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_org FROM public.organizations
  WHERE p_invite_code IS NOT NULL
    AND upper(invite_code) = upper(btrim(p_invite_code))
  LIMIT 1;
  IF v_org.id IS NULL THEN
    RAISE EXCEPTION 'Invalid invite code';
  END IF;

  SELECT lower(u.email) INTO v_email
  FROM auth.users u WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL;

  IF v_email IS NOT NULL THEN
    SELECT mp.id INTO v_invited FROM public.member_profiles mp
    WHERE mp.org_id = v_org.id AND mp.user_id IS NULL AND lower(mp.email) = v_email
      AND mp.membership_status::text <> 'removed'
    ORDER BY mp.created_at
    LIMIT 1
    FOR UPDATE;
  END IF;

  PERFORM public._join_as_general_member(v_org.id, p_user_id, v_invited);

  RETURN jsonb_build_object('id', v_org.id, 'name', v_org.name, 'type', v_org.type);
END;
$$;
