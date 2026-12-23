-- Agent 05: messages, alerts and chats move to the shared permission system
-- (has_permission, migration 101). Access now comes from a person's role plus
-- every seat they hold, not from a fixed list of officer roles.
--
--   sending chapter texts and emails, approving them, reading delivery
--   results                                  -> send_mass_texts
--   scheduling announcements                 -> send_announcements (or send_mass_texts)
--   moderating chats (hide, pin, clear, timeouts, room settings, members)
--                                            -> send_mass_texts, manage_events
--                                               or manage_org_settings (same
--                                               three the app already used)
--
-- The two-person rule for chapter-wide texts is unchanged: it calls
-- can_send_org_messages, which now asks has_permission.
--
-- Additive and safe to run twice. Functions use search_path = ''.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_send_org_messages(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_permission(p_org_id, 'send_mass_texts');
$$;

CREATE OR REPLACE FUNCTION public.can_moderate_chat(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_permission(p_org_id, 'send_mass_texts')
      OR public.has_permission(p_org_id, 'manage_events')
      OR public.has_permission(p_org_id, 'manage_org_settings');
$$;

REVOKE ALL ON FUNCTION public.can_moderate_chat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_moderate_chat(uuid) TO authenticated, service_role;

-- Everyone in a chapter whose role or current seat grants a permission. For
-- the server's alert sender only (it never runs as a signed-in person).
CREATE OR REPLACE FUNCTION public.org_permission_holders(p_org_id uuid, p_permission text)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH members AS (
    SELECT om.user_id, om.role, om.status::text AS status
    FROM public.org_members om
    WHERE om.org_id = p_org_id
      AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
      AND public.membership_has_live_support_access(om.id)
  ), chapter AS (
    SELECT public.org_today(p_org_id) AS today
  )
  SELECT m.user_id FROM members m
  JOIN public.role_permissions r ON r.role = m.role AND r.permission = p_permission
  UNION
  SELECT m.user_id
  FROM members m
  JOIN public.org_position_holders h ON h.org_id = p_org_id AND h.user_id = m.user_id
  JOIN public.org_positions p ON p.id = h.position_id AND p.org_id = h.org_id
  JOIN public.position_permissions pp ON pp.position_id = p.id AND pp.permission = p_permission
  JOIN public.permissions perm ON perm.key = pp.permission AND perm.delegable
  CROSS JOIN chapter
  WHERE public.is_seat_eligible_status(m.status)
    AND (h.starts_on IS NULL OR h.starts_on <= chapter.today)
    AND (h.ends_on IS NULL OR h.ends_on > chapter.today);
$$;

REVOKE ALL ON FUNCTION public.org_permission_holders(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.org_permission_holders(uuid, text) TO service_role;

-- ---------------------------------------------------------------------------
-- Scheduled messages: announcements or chapter texts and emails
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS scheduled_messages_officer ON public.scheduled_messages;
DROP POLICY IF EXISTS scheduled_messages_permission ON public.scheduled_messages;
CREATE POLICY scheduled_messages_permission ON public.scheduled_messages
  FOR ALL TO authenticated
  USING (public.has_permission(org_id, 'send_announcements') OR public.has_permission(org_id, 'send_mass_texts'))
  WITH CHECK (public.has_permission(org_id, 'send_announcements') OR public.has_permission(org_id, 'send_mass_texts'));

-- ---------------------------------------------------------------------------
-- Chat messages (migration 122): officers' powers now come from permissions
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_chat_message_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  NEW.sender_id := OLD.sender_id;
  NEW.sender_name := OLD.sender_name;
  NEW.room_id := OLD.room_id;
  NEW.org_id := OLD.org_id;
  NEW.parent_id := OLD.parent_id;
  NEW.created_at := OLD.created_at;

  IF v_uid IS NULL THEN
    RETURN NEW; -- server jobs
  END IF;

  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.attachment_url IS DISTINCT FROM OLD.attachment_url THEN
    IF v_uid IS DISTINCT FROM OLD.sender_id THEN
      RAISE EXCEPTION 'Only the person who sent a message can change it.' USING ERRCODE = '42501';
    END IF;
    IF OLD.hidden_at IS NOT NULL THEN
      RAISE EXCEPTION 'A hidden message cannot be changed.' USING ERRCODE = '42501';
    END IF;
    NEW.edited_at := now();
  ELSE
    NEW.edited_at := OLD.edited_at;
  END IF;

  IF NEW.hidden_at IS DISTINCT FROM OLD.hidden_at OR NEW.hidden_by IS DISTINCT FROM OLD.hidden_by THEN
    IF NOT public.can_moderate_chat(OLD.org_id) THEN
      RAISE EXCEPTION 'Only officers can hide messages.' USING ERRCODE = '42501';
    END IF;
    IF NEW.hidden_at IS NULL THEN
      NEW.hidden_by := NULL;
    ELSE
      NEW.hidden_at := now();
      NEW.hidden_by := v_uid;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS chat_messages_select ON public.chat_messages;
CREATE POLICY chat_messages_select ON public.chat_messages
  FOR SELECT
  USING (
    public.is_chat_room_member(room_id)
    AND (hidden_at IS NULL OR sender_id = (SELECT auth.uid()) OR public.can_moderate_chat(org_id))
  );

DROP POLICY IF EXISTS chat_messages_update ON public.chat_messages;
CREATE POLICY chat_messages_update ON public.chat_messages
  FOR UPDATE
  USING (((sender_id = (SELECT auth.uid())) AND public.is_chat_room_member(room_id)) OR public.can_moderate_chat(org_id))
  WITH CHECK (((sender_id = (SELECT auth.uid())) AND public.is_chat_room_member(room_id)) OR public.can_moderate_chat(org_id));

CREATE OR REPLACE FUNCTION public.hide_chat_room_messages(p_room_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_org uuid;
  v_count integer;
BEGIN
  SELECT r.org_id INTO v_org FROM public.chat_rooms r WHERE r.id = p_room_id AND r.room_type <> 'dm';
  IF v_org IS NULL OR v_uid IS NULL OR NOT public.can_moderate_chat(v_org) OR NOT public.is_chat_room_member(p_room_id) THEN
    RAISE EXCEPTION 'Only officers in this chat can clear it.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.chat_messages
  SET hidden_at = now(), hidden_by = v_uid
  WHERE room_id = p_room_id AND hidden_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (v_org, v_uid, 'chat_cleared', 'chat_room', p_room_id::text, jsonb_build_object('hidden_count', v_count));

  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- Chat rooms, members and screenshot alerts
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS chat_rooms_officer_delete ON public.chat_rooms;
DROP POLICY IF EXISTS chat_rooms_moderator_delete ON public.chat_rooms;
CREATE POLICY chat_rooms_moderator_delete ON public.chat_rooms
  FOR DELETE USING (public.can_moderate_chat(org_id));

DROP POLICY IF EXISTS chat_rooms_officer_update ON public.chat_rooms;
DROP POLICY IF EXISTS chat_rooms_moderator_update ON public.chat_rooms;
CREATE POLICY chat_rooms_moderator_update ON public.chat_rooms
  FOR UPDATE USING (public.can_moderate_chat(org_id)) WITH CHECK (public.can_moderate_chat(org_id));

DROP POLICY IF EXISTS chat_room_members_delete ON public.chat_room_members;
CREATE POLICY chat_room_members_delete ON public.chat_room_members
  FOR DELETE USING ((user_id = (SELECT auth.uid())) OR public.can_moderate_chat(org_id));

DROP POLICY IF EXISTS chat_room_members_select ON public.chat_room_members;
CREATE POLICY chat_room_members_select ON public.chat_room_members
  FOR SELECT USING (public.is_chat_room_member(room_id) OR public.can_moderate_chat(org_id));

DROP POLICY IF EXISTS chat_room_members_update ON public.chat_room_members;
CREATE POLICY chat_room_members_update ON public.chat_room_members
  FOR UPDATE
  USING (((user_id = (SELECT auth.uid())) AND public.is_org_member(org_id)) OR public.can_moderate_chat(org_id))
  WITH CHECK (((user_id = (SELECT auth.uid())) AND public.is_org_member(org_id)) OR public.can_moderate_chat(org_id));

CREATE OR REPLACE FUNCTION public.can_add_chat_room_member(p_room_id uuid, p_org_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.chat_rooms r
    WHERE r.id = p_room_id
      AND r.org_id = p_org_id
      AND public.is_org_member(r.org_id)
      AND (r.created_by = auth.uid() OR public.can_moderate_chat(r.org_id))
      AND (r.room_type <> 'dm' OR p_user_id = ANY (r.dm_user_ids))
      AND EXISTS (
        SELECT 1 FROM public.org_members om
        WHERE om.org_id = r.org_id
          AND om.user_id = p_user_id
          AND om.status NOT IN ('removed', 'pending_invite')
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.protect_chat_room_member_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_end_user_session() THEN
    RETURN NEW;
  END IF;
  IF NEW.room_id IS DISTINCT FROM OLD.room_id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'chat membership cannot be moved' USING ERRCODE = '42501';
  END IF;
  IF NEW.timeout_until IS DISTINCT FROM OLD.timeout_until AND NOT public.can_moderate_chat(OLD.org_id) THEN
    RAISE EXCEPTION 'only officers can change a chat timeout' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS chat_screenshot_alerts_officer_select ON public.chat_screenshot_alerts;
DROP POLICY IF EXISTS chat_screenshot_alerts_moderator_select ON public.chat_screenshot_alerts;
CREATE POLICY chat_screenshot_alerts_moderator_select ON public.chat_screenshot_alerts
  FOR SELECT USING (public.can_moderate_chat(org_id) OR (user_id = (SELECT auth.uid())));
