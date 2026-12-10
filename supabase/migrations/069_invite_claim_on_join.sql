-- 069: joining claims the roster row the member was invited or imported as.
--
-- An invited or imported member already has a roster row (matched by email,
-- no linked account). Joining used to add a second row, so they appeared
-- twice, and the role chosen on the invite was thrown away. Joining now links
-- the existing row. The invited role is applied only when the account's email
-- is confirmed, and never for executive roles, which are assigned in Settings.
-- Idempotent. Needs 063.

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
  v_email TEXT;
  v_confirmed BOOLEAN;
  v_name TEXT;
  v_invited member_profiles%ROWTYPE;
  v_role TEXT := 'general_member';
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

  SELECT lower(u.email), u.email_confirmed_at IS NOT NULL, NULLIF(pr.full_name, '')
  INTO v_email, v_confirmed, v_name
  FROM auth.users u LEFT JOIN profiles pr ON pr.id = u.id
  WHERE u.id = p_user_id;

  -- The roster row this person was invited or imported as, if any.
  IF v_email IS NOT NULL THEN
    SELECT * INTO v_invited FROM member_profiles mp
    WHERE mp.org_id = v_org.id AND mp.user_id IS NULL AND lower(mp.email) = v_email
    ORDER BY mp.created_at
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF v_invited.id IS NOT NULL AND v_confirmed
     AND v_invited.role IS NOT NULL
     AND v_invited.role::text NOT IN ('owner', 'president', 'vice_president', 'treasurer', 'advisor', 'university_admin', 'campus_rec_admin') THEN
    v_role := v_invited.role::text;
  END IF;

  IF v_status IS NULL THEN
    INSERT INTO org_members (org_id, user_id, role, status)
    VALUES (v_org.id, p_user_id, v_role, 'active');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM member_profiles mp WHERE mp.org_id = v_org.id AND mp.user_id = p_user_id) THEN
    IF v_invited.id IS NOT NULL THEN
      UPDATE member_profiles
      SET user_id = p_user_id,
          membership_status = CASE WHEN membership_status::text = 'pending_invite' THEN 'active' ELSE membership_status END,
          role = v_role,
          -- An invite only knows the email, so its name is the part before the @.
          full_name = CASE
            WHEN v_name IS NOT NULL AND full_name = split_part(email, '@', 1) THEN v_name
            ELSE full_name
          END
      WHERE id = v_invited.id;
    ELSE
      INSERT INTO member_profiles (org_id, user_id, full_name, email, role, membership_status)
      VALUES (
        v_org.id, p_user_id,
        COALESCE(v_name, split_part(COALESCE(v_email, 'member@local'), '@', 1)),
        COALESCE(v_email, 'member@local'), 'general_member', 'active'
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('id', v_org.id, 'name', v_org.name, 'type', v_org.type);
END;
$$;
REVOKE ALL ON FUNCTION join_org_by_invite_code(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION join_org_by_invite_code(UUID, TEXT) TO service_role;
