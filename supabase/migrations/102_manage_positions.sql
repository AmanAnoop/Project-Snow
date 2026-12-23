-- The RPCs own position writes. Direct requests may read the same records.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.org_positions, public.org_position_holders FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.position_manager_role(p_org_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.role FROM public.org_members m
  JOIN public.organizations o ON o.id = m.org_id
  WHERE m.org_id = p_org_id AND m.user_id = (SELECT auth.uid())
    AND public.is_seat_eligible_status(m.status::text)
    AND public.membership_has_live_support_access(m.id)
    AND m.role IN ('owner', 'president', 'advisor')
    AND (o.settings ->> 'platform_suspended') IS DISTINCT FROM 'true';
$$;

CREATE OR REPLACE FUNCTION public.position_permission_keys(p_position_id uuid)
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pp.permission FROM public.position_permissions pp WHERE pp.position_id = p_position_id;
$$;

CREATE OR REPLACE FUNCTION public.position_actor_can_delegate(
  p_org_id uuid, p_role text, p_permissions text[]
)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(p_permissions) AS requested(permission)
    LEFT JOIN public.permissions p ON p.key = requested.permission
    WHERE p.key IS NULL OR NOT p.delegable OR (p_role = 'advisor' AND p.sensitive)
      OR NOT public.has_permission(p_org_id, p.key)
  );
$$;

CREATE OR REPLACE FUNCTION public.save_org_position(
  p_org_id uuid, p_position_id uuid, p_key text, p_title text, p_description text,
  p_set_description boolean, p_permissions text[]
)
RETURNS public.org_positions LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role text;
  v_position public.org_positions;
  v_before text[];
  v_after text[];
  v_today date := public.org_today(p_org_id);
BEGIN
  -- Serialize all permission grants and membership changes for this actor and chapter.
  PERFORM 1 FROM public.organizations WHERE id = p_org_id FOR UPDATE;
  PERFORM 1 FROM public.org_members WHERE org_id = p_org_id AND user_id = v_actor FOR UPDATE;
  v_role := public.position_manager_role(p_org_id);
  IF v_role IS NULL OR v_role = 'advisor' THEN
    RAISE EXCEPTION 'Only the owner or president can edit positions.' USING ERRCODE = '42501';
  END IF;
  IF p_position_id IS NOT NULL THEN
    SELECT * INTO v_position FROM public.org_positions
      WHERE org_id = p_org_id AND id = p_position_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Position not found.' USING ERRCODE = 'P0002'; END IF;
    IF public.is_role_position_key(v_position.key) THEN
      RAISE EXCEPTION 'This position follows the role on the Members tab.' USING ERRCODE = '42501';
    END IF;
    v_before := ARRAY(SELECT public.position_permission_keys(v_position.id) ORDER BY 1);
  ELSE
    IF p_key IS NULL OR p_key !~ '^[a-z0-9_]{1,48}$' OR public.is_role_position_key(p_key)
       OR p_key IN ('internal_vice_president', 'external_vice_president') OR p_title IS NULL THEN
      RAISE EXCEPTION 'Choose a different position name.' USING ERRCODE = '22023';
    END IF;
    v_before := ARRAY[]::text[];
  END IF;
  IF p_title IS NOT NULL AND (char_length(btrim(p_title)) NOT BETWEEN 2 AND 80 OR
      lower(regexp_replace(btrim(p_title), '[^a-zA-Z0-9]+', '', 'g')) IN ('owner', 'owneradmin', 'president')) THEN
    RAISE EXCEPTION 'Choose a different position name.' USING ERRCODE = '22023';
  END IF;
  IF char_length(p_description) > 300 THEN
    RAISE EXCEPTION 'Keep the description under 300 characters.' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.org_positions p WHERE p.org_id = p_org_id
      AND p.id IS DISTINCT FROM p_position_id AND lower(p.title) = lower(btrim(p_title))
  ) THEN
    RAISE EXCEPTION 'There is already a position with this name.' USING ERRCODE = '23505';
  END IF;

  v_after := CASE WHEN p_permissions IS NULL THEN v_before ELSE
    ARRAY(SELECT DISTINCT permission FROM unnest(p_permissions) AS permission ORDER BY 1) END;
  IF v_after IS DISTINCT FROM v_before THEN
    IF NOT public.position_actor_can_delegate(p_org_id, v_role, v_after) THEN
      RAISE EXCEPTION 'You can only pass on permissions you hold and can share.' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.org_position_holders h WHERE h.position_id = p_position_id
        AND h.user_id = v_actor AND (h.ends_on IS NULL OR h.ends_on > v_today)
    ) THEN
      RAISE EXCEPTION 'You cannot change permissions for a position you hold.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_position_id IS NULL THEN
    INSERT INTO public.org_positions (org_id, key, title, description, sort_order)
    VALUES (p_org_id, p_key, btrim(p_title), p_description, 20)
    RETURNING * INTO v_position;
  ELSE
    UPDATE public.org_positions SET title = coalesce(btrim(p_title), title),
      description = CASE WHEN p_set_description THEN p_description ELSE description END
    WHERE id = p_position_id RETURNING * INTO v_position;
  END IF;
  IF v_after IS DISTINCT FROM v_before THEN
    DELETE FROM public.position_permissions pp
      WHERE pp.position_id = v_position.id AND NOT (pp.permission = ANY (v_after));
    INSERT INTO public.position_permissions (position_id, permission)
      SELECT v_position.id, permission FROM unnest(v_after) AS permission ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO public.activity_events (org_id, actor_id, entity_type, entity_id, action, summary, metadata)
  VALUES (p_org_id, v_actor, 'position', v_position.id,
    CASE WHEN p_position_id IS NULL THEN 'created' ELSE 'updated' END,
    concat('saved ', v_position.title), jsonb_build_object('before', v_before, 'after', v_after));

  RETURN v_position;
END;
$$;

CREATE OR REPLACE FUNCTION public.change_org_position_holder(
  p_org_id uuid, p_position_id uuid, p_member_id uuid, p_holder_id uuid, p_replace boolean
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_role text;
  v_member uuid;
  v_position public.org_positions;
  v_holder public.org_position_holders;
  v_permissions text[];
  v_today date := public.org_today(p_org_id);
BEGIN
  PERFORM 1 FROM public.organizations WHERE id = p_org_id FOR UPDATE;
  PERFORM 1 FROM public.org_members WHERE org_id = p_org_id AND user_id = v_actor FOR UPDATE;
  v_role := public.position_manager_role(p_org_id);
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Only the owner, president or advisor can assign positions.' USING ERRCODE = '42501';
  END IF;
  IF p_holder_id IS NOT NULL THEN
    SELECT * INTO v_holder FROM public.org_position_holders WHERE id = p_holder_id AND org_id = p_org_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Term not found.' USING ERRCODE = 'P0002'; END IF;
    p_position_id := v_holder.position_id;
  END IF;
  SELECT * INTO v_position FROM public.org_positions WHERE id = p_position_id AND org_id = p_org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Position not found.' USING ERRCODE = 'P0002'; END IF;
  IF public.is_role_position_key(v_position.key) THEN
    RAISE EXCEPTION 'This position follows the role on the Members tab.' USING ERRCODE = '42501';
  END IF;
  v_permissions := ARRAY(SELECT public.position_permission_keys(p_position_id));
  IF (v_role = 'advisor' AND (
        v_position.key IN ('internal_vice_president', 'external_vice_president')
        OR lower(regexp_replace(v_position.title, '[^a-zA-Z0-9]+', '', 'g')) LIKE '%vicepresident%'
      ))
      OR NOT public.position_actor_can_delegate(p_org_id, v_role, v_permissions) THEN
    RAISE EXCEPTION 'You cannot assign or end this position.' USING ERRCODE = '42501';
  END IF;

  IF p_holder_id IS NOT NULL THEN
    IF v_holder.user_id = v_actor OR v_holder.source <> 'manual' THEN
      RAISE EXCEPTION 'You cannot end that term.' USING ERRCODE = '42501';
    END IF;
    IF v_holder.ends_on <= v_today THEN RETURN v_holder.id; END IF;
    UPDATE public.org_position_holders SET ends_on = greatest(starts_on, v_today)
    WHERE id = p_holder_id;
    RETURN v_holder.id;
  END IF;

  SELECT mp.user_id INTO v_member
  FROM public.member_profiles mp
  JOIN public.org_members m ON m.org_id = mp.org_id AND m.user_id = mp.user_id
  WHERE mp.id = p_member_id AND mp.org_id = p_org_id AND public.is_seat_eligible_status(m.status::text)
    AND public.membership_has_live_support_access(m.id)
  FOR UPDATE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose a member who has joined and is active.' USING ERRCODE = '22023'; END IF;
  IF v_member = v_actor OR (p_replace AND EXISTS (
    SELECT 1 FROM public.org_position_holders h WHERE h.position_id = p_position_id
      AND h.user_id = v_actor AND coalesce(h.starts_on, v_today) <= v_today
      AND (h.ends_on IS NULL OR h.ends_on > v_today)
  )) THEN
    RAISE EXCEPTION 'You cannot change your own term.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.org_position_holders h WHERE h.position_id = p_position_id
      AND h.user_id = v_member AND (h.ends_on IS NULL OR h.ends_on > v_today)
  ) THEN
    RAISE EXCEPTION 'That member already has a term in this position.' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.org_position_holders (org_id, position_id, user_id, member_id, starts_on, source)
  VALUES (p_org_id, p_position_id, v_member, p_member_id, v_today, 'manual')
  RETURNING * INTO v_holder;

  IF p_replace THEN
    UPDATE public.org_position_holders h SET ends_on = v_today
      WHERE h.position_id = p_position_id AND h.org_id = p_org_id AND h.id <> v_holder.id AND h.source = 'manual'
        AND coalesce(h.starts_on, v_today) <= v_today AND (h.ends_on IS NULL OR h.ends_on > v_today);
  END IF;
  INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
  VALUES (v_member, p_org_id, 'general', left(concat('You now hold ', v_position.title), 200),
    'You can see your positions in Settings.', '/settings/positions');
  RETURN v_holder.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.audit_org_position_holder()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.activity_events (org_id, actor_id, entity_type, entity_id, action, summary, metadata)
  VALUES (NEW.org_id, auth.uid(), 'position', NEW.position_id,
    CASE WHEN TG_OP = 'INSERT' THEN 'term_started' WHEN NEW.ends_on IS NULL THEN 'term_resumed' ELSE 'term_ended' END,
    CASE WHEN TG_OP = 'INSERT' THEN 'assigned a holder' WHEN NEW.ends_on IS NULL THEN 'resumed a term' ELSE 'ended a term' END,
    jsonb_build_object('holder_id', NEW.id, 'user_id', NEW.user_id, 'source', NEW.source,
      'starts_on', NEW.starts_on, 'ends_on', NEW.ends_on));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_org_position_holder ON public.org_position_holders;
CREATE TRIGGER trg_audit_org_position_holder AFTER INSERT OR UPDATE OF ends_on ON public.org_position_holders
  FOR EACH ROW EXECUTE FUNCTION public.audit_org_position_holder();

REVOKE ALL ON FUNCTION public.position_manager_role(uuid), public.position_permission_keys(uuid),
  public.position_actor_can_delegate(uuid, text, text[]), public.audit_org_position_holder()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_org_position(uuid, uuid, text, text, text, boolean, text[]),
  public.change_org_position_holder(uuid, uuid, uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_org_position(uuid, uuid, text, text, text, boolean, text[]),
  public.change_org_position_holder(uuid, uuid, uuid, uuid, boolean) TO authenticated;
