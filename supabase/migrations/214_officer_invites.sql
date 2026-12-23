-- 214: Officer invites that work once and are tied to one seat.
--
-- The president (or owner) invites one email address to one seat. The link
-- works once, for that verified email only, until it expires or is taken back.
-- Accepting it makes the person a member if they are not one yet, then gives
-- them that seat. Only an owner can invite someone to the owner seat.
-- Only a hash of the link's secret is stored.
--
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public.org_officer_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  position_id uuid NOT NULL REFERENCES public.org_positions(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$'),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  accepted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_org_officer_invites_org ON public.org_officer_invites (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_org_officer_invites_position ON public.org_officer_invites (position_id);
CREATE INDEX IF NOT EXISTS idx_org_officer_invites_created_by ON public.org_officer_invites (created_by);
CREATE INDEX IF NOT EXISTS idx_org_officer_invites_accepted_by ON public.org_officer_invites (accepted_by);
CREATE INDEX IF NOT EXISTS idx_org_officer_invites_revoked_by ON public.org_officer_invites (revoked_by);
-- One open invite per seat and email.
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_officer_invites_open
  ON public.org_officer_invites (position_id, email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

ALTER TABLE public.org_officer_invites ENABLE ROW LEVEL SECURITY;

-- The president or owner of the chapter.
CREATE OR REPLACE FUNCTION public.is_org_president_or_owner(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = p_org_id
      AND om.user_id = (SELECT auth.uid())
      AND om.status::text NOT IN ('removed', 'pending_invite')
      AND om.role IN ('owner', 'president')
  );
$$;
REVOKE ALL ON FUNCTION public.is_org_president_or_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_org_president_or_owner(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS org_officer_invites_select ON public.org_officer_invites;
CREATE POLICY org_officer_invites_select ON public.org_officer_invites
  FOR SELECT TO authenticated
  USING (public.is_org_president_or_owner(org_id));

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.org_officer_invites FROM anon, authenticated;
-- token_hash is never readable from the browser.
REVOKE SELECT ON public.org_officer_invites FROM anon, authenticated;
GRANT SELECT (id, org_id, position_id, email, expires_at, created_by, created_at,
              accepted_at, accepted_by, revoked_at, revoked_by)
  ON public.org_officer_invites TO authenticated;

-- Gives p_user_id the seat p_position_id. For a role seat their role becomes
-- that seat, which also moves the seat's open tasks to them and ends their old
-- role seat (people rotate at handoff time). An owner or president keeps their
-- role and is added as a holder instead, so giving them a second seat never
-- takes away the top role; the owner seat is the exception and always makes
-- them an owner. Other seats just add them as a holder.
-- Internal: callers check access.
CREATE OR REPLACE FUNCTION public._give_seat(
  p_org_id uuid,
  p_position_id uuid,
  p_user_id uuid,
  p_starts_on date DEFAULT NULL
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_role text;
  v_today date := public.org_today(p_org_id);
  v_member uuid;
BEGIN
  SELECT p.key INTO v_key FROM public.org_positions p
  WHERE p.id = p_position_id AND p.org_id = p_org_id;
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'seat_not_found' USING ERRCODE = 'P0001';
  END IF;

  SELECT om.role INTO v_role FROM public.org_members om
  WHERE om.org_id = p_org_id AND om.user_id = p_user_id;

  -- The owner seat always makes them an owner, so a handoff to the president
  -- can never leave the chapter without one.
  IF v_key = 'owner' OR (
       public.is_role_position_key(v_key)
       AND (v_role IS NULL OR v_role NOT IN ('owner', 'president') OR v_role = v_key)
     ) THEN
    IF v_role IS DISTINCT FROM v_key THEN
      PERFORM public._set_membership(p_org_id, p_user_id, v_key, NULL);
    END IF;
    RETURN 'role';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.org_position_holders h
    WHERE h.position_id = p_position_id AND h.user_id = p_user_id
      AND (h.ends_on IS NULL OR h.ends_on > v_today)
  ) THEN
    SELECT mp.id INTO v_member FROM public.member_profiles mp
    WHERE mp.org_id = p_org_id AND mp.user_id = p_user_id LIMIT 1;
    INSERT INTO public.org_position_holders (org_id, position_id, user_id, member_id, starts_on)
    VALUES (p_org_id, p_position_id, p_user_id, v_member, coalesce(p_starts_on, v_today));
  END IF;
  RETURN 'holder';
END;
$$;
REVOKE ALL ON FUNCTION public._give_seat(uuid, uuid, uuid, date) FROM PUBLIC, anon, authenticated;

-- President or owner: invite one email to one seat. Returns the secret once;
-- the app turns it into a link. Expires after 1 to 30 days (default 7).
CREATE OR REPLACE FUNCTION public.create_officer_invite(
  p_org_id uuid,
  p_position_id uuid,
  p_email text,
  p_days int DEFAULT 7
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_title text;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
  v_id uuid;
  v_expires timestamptz := now() + make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30));
BEGIN
  IF NOT public.is_org_president_or_owner(p_org_id) THEN
    RAISE EXCEPTION 'Only the president or an owner can give seats' USING ERRCODE = '42501';
  END IF;

  SELECT p.key, p.title INTO v_key, v_title FROM public.org_positions p
  WHERE p.id = p_position_id AND p.org_id = p_org_id;
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'seat_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF v_key = 'owner' AND public.org_role(p_org_id) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Only an owner can invite someone to be an owner' USING ERRCODE = '42501';
  END IF;
  IF v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = 'P0001';
  END IF;

  -- A new invite for the same seat and email replaces the open one.
  UPDATE public.org_officer_invites
     SET revoked_at = now(), revoked_by = (SELECT auth.uid())
   WHERE position_id = p_position_id AND email = v_email
     AND accepted_at IS NULL AND revoked_at IS NULL;

  INSERT INTO public.org_officer_invites (org_id, position_id, email, token_hash, expires_at, created_by)
  VALUES (p_org_id, p_position_id, v_email,
          encode(extensions.digest(v_token, 'sha256'), 'hex'), v_expires, (SELECT auth.uid()))
  RETURNING id INTO v_id;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (p_org_id, (SELECT auth.uid()), 'officer_invite_created', 'org_officer_invites', v_id::text,
          jsonb_build_object('seat', v_key, 'expires_at', v_expires));

  RETURN jsonb_build_object('id', v_id, 'token', v_token, 'expires_at', v_expires,
                            'seat_title', v_title, 'email', v_email);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_officer_invite(p_invite_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT org_id INTO v_org FROM public.org_officer_invites WHERE id = p_invite_id;
  IF v_org IS NULL OR NOT public.is_org_president_or_owner(v_org) THEN
    RAISE EXCEPTION 'Invite not found' USING ERRCODE = '42501';
  END IF;
  UPDATE public.org_officer_invites
     SET revoked_at = now(), revoked_by = (SELECT auth.uid())
   WHERE id = p_invite_id AND accepted_at IS NULL AND revoked_at IS NULL;
  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id)
  VALUES (v_org, (SELECT auth.uid()), 'officer_invite_revoked', 'org_officer_invites', p_invite_id::text);
END;
$$;

-- What an invite link is for, without using it. Shows the seat and chapter
-- only to someone holding the secret.
CREATE OR REPLACE FUNCTION public.officer_invite_preview(p_token text)
RETURNS TABLE (org_name text, seat_title text, state text, expires_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT o.name, p.title,
         CASE
           WHEN i.accepted_at IS NOT NULL THEN 'used'
           WHEN i.revoked_at IS NOT NULL THEN 'revoked'
           WHEN i.expires_at <= now() THEN 'expired'
           ELSE 'open'
         END,
         i.expires_at
  FROM public.org_officer_invites i
  JOIN public.organizations o ON o.id = i.org_id
  JOIN public.org_positions p ON p.id = i.position_id
  WHERE i.token_hash = encode(extensions.digest(btrim(coalesce(p_token, '')), 'sha256'), 'hex')
  LIMIT 1;
$$;

-- Signed-in person: use an officer invite. Works once, for the invited
-- verified email only.
CREATE OR REPLACE FUNCTION public.accept_officer_invite(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_inv public.org_officer_invites%ROWTYPE;
  v_email text;
  v_confirmed boolean;
  v_match uuid;
  v_how text;
  v_title text;
  v_org_type text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv FROM public.org_officer_invites
  WHERE token_hash = encode(extensions.digest(btrim(coalesce(p_token, '')), 'sha256'), 'hex')
  FOR UPDATE;
  IF v_inv.id IS NULL THEN
    RAISE EXCEPTION 'invite_invalid' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'invite_used' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'invite_revoked' USING ERRCODE = 'P0001';
  END IF;
  IF v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'invite_expired' USING ERRCODE = 'P0001';
  END IF;

  -- The person who sent it must still be allowed to give this seat.
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members om
    JOIN public.org_positions p ON p.id = v_inv.position_id
    WHERE om.org_id = v_inv.org_id AND om.user_id = v_inv.created_by
      AND om.status::text NOT IN ('removed', 'pending_invite')
      AND (om.role = 'owner' OR (om.role = 'president' AND p.key <> 'owner'))
  ) THEN
    RAISE EXCEPTION 'invite_revoked' USING ERRCODE = 'P0001';
  END IF;

  SELECT lower(u.email), u.email_confirmed_at IS NOT NULL INTO v_email, v_confirmed
  FROM auth.users u WHERE u.id = v_uid;
  IF NOT coalesce(v_confirmed, false) OR v_email IS DISTINCT FROM v_inv.email THEN
    RAISE EXCEPTION 'invite_wrong_account' USING ERRCODE = 'P0001';
  END IF;

  -- Become a member first if needed (an unclaimed roster entry with this email
  -- is taken over).
  SELECT mp.id INTO v_match FROM public.member_profiles mp
  WHERE mp.org_id = v_inv.org_id AND mp.user_id IS NULL AND lower(mp.email) = v_email
    AND mp.membership_status::text <> 'removed'
  ORDER BY mp.created_at LIMIT 1;
  PERFORM public._join_as_general_member(v_inv.org_id, v_uid, v_match);

  -- Alumni, inactive or suspended members cannot hold a seat.
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = v_inv.org_id AND om.user_id = v_uid
      AND public.is_seat_eligible_status(om.status::text)
  ) THEN
    RAISE EXCEPTION 'invite_not_eligible' USING ERRCODE = 'P0001';
  END IF;

  v_how := public._give_seat(v_inv.org_id, v_inv.position_id, v_uid, NULL);

  UPDATE public.org_officer_invites
     SET accepted_at = now(), accepted_by = v_uid
   WHERE id = v_inv.id;

  SELECT p.title INTO v_title FROM public.org_positions p WHERE p.id = v_inv.position_id;
  SELECT o.type::text INTO v_org_type FROM public.organizations o WHERE o.id = v_inv.org_id;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (v_inv.org_id, v_uid, 'officer_invite_accepted', 'org_officer_invites', v_inv.id::text,
          jsonb_build_object('seat_title', v_title, 'given_as', v_how));

  IF v_inv.created_by IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (v_inv.created_by, v_inv.org_id, 'general',
            left(coalesce(v_title, 'A seat') || ' invite accepted', 200),
            'They now hold the seat.', '/settings');
  END IF;

  RETURN jsonb_build_object('org_id', v_inv.org_id, 'org_type', v_org_type, 'seat_title', v_title);
END;
$$;

REVOKE ALL ON FUNCTION public.create_officer_invite(uuid, uuid, text, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_officer_invite(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.accept_officer_invite(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.officer_invite_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_officer_invite(uuid, uuid, text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_officer_invite(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_officer_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.officer_invite_preview(text) TO anon, authenticated;
