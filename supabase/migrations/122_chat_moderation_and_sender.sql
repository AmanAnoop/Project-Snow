-- Agent 05, fixes 9, 10 and 11.
--
--  9. Officers could rewrite anyone's chat message. Now officers may hide or
--     pin a message, never change its words. Only the sender edits, and an
--     edited message is marked.
-- 10. "Clear chat" deleted every message for good, with no record. It now
--     hides them and logs who did it (hide_chat_room_messages).
-- 11. A member could post an interchapter message as someone else: the rule
--     on `messages` checked membership but not the sender, and the sender's
--     name came from the browser. Now the sender must be the signed-in person
--     and the name is looked up in the database.
--
-- Additive and safe to run twice. Nothing is deleted.

ALTER TABLE public.chat_messages
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS hidden_at timestamptz,
  ADD COLUMN IF NOT EXISTS hidden_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_fk_chat_messages_hidden_by ON public.chat_messages (hidden_by);

CREATE OR REPLACE FUNCTION public.protect_chat_message_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- Who wrote it, where, and when never change.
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
    IF NOT public.is_org_officer(OLD.org_id) THEN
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

DROP TRIGGER IF EXISTS trg_protect_chat_message_fields ON public.chat_messages;
CREATE TRIGGER trg_protect_chat_message_fields
  BEFORE UPDATE ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.protect_chat_message_fields();

-- Reading: a hidden message stays visible to its sender and to officers (who
-- see it marked as hidden and can show it again), not to the rest.
DROP POLICY IF EXISTS chat_messages_select ON public.chat_messages;
CREATE POLICY chat_messages_select ON public.chat_messages
  FOR SELECT
  USING (
    is_chat_room_member(room_id)
    AND (hidden_at IS NULL OR sender_id = (SELECT auth.uid()) OR is_org_officer(org_id))
  );

-- Changing: the sender (words) or an officer (hide, pin). The trigger above
-- decides which columns each may touch.
DROP POLICY IF EXISTS chat_messages_update ON public.chat_messages;
CREATE POLICY chat_messages_update ON public.chat_messages
  FOR UPDATE
  USING (((sender_id = (SELECT auth.uid())) AND is_chat_room_member(room_id)) OR is_org_officer(org_id))
  WITH CHECK (((sender_id = (SELECT auth.uid())) AND is_chat_room_member(room_id)) OR is_org_officer(org_id));

-- Deleting: only your own message. Officers hide instead.
DROP POLICY IF EXISTS chat_messages_delete_officer ON public.chat_messages;
DROP POLICY IF EXISTS chat_messages_delete_own ON public.chat_messages;
CREATE POLICY chat_messages_delete_own ON public.chat_messages
  FOR DELETE
  USING ((sender_id = (SELECT auth.uid())) AND is_chat_room_member(room_id) AND hidden_at IS NULL);

-- "Clear chat": hides every visible message in a room and logs it.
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
  -- An officer clears a group chat they are in; never a direct message.
  IF v_org IS NULL OR v_uid IS NULL OR NOT public.is_org_officer(v_org) OR NOT public.is_chat_room_member(p_room_id) THEN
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

REVOKE ALL ON FUNCTION public.hide_chat_room_messages(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hide_chat_room_messages(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. Interchapter messages: the sender is always the signed-in person.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS messages_officer_insert ON public.messages;
DROP POLICY IF EXISTS messages_insert_as_self ON public.messages;
CREATE POLICY messages_insert_as_self ON public.messages
  FOR INSERT
  WITH CHECK (sender_id = (SELECT auth.uid()) AND is_org_member(org_id));

CREATE OR REPLACE FUNCTION public.set_message_sender()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW; -- server jobs set their own sender
  END IF;
  NEW.sender_id := v_uid;
  NEW.sender_name := COALESCE(
    (SELECT NULLIF(trim(p.full_name), '') FROM public.profiles p WHERE p.id = v_uid),
    (SELECT NULLIF(trim(mp.full_name), '') FROM public.member_profiles mp
      WHERE mp.user_id = v_uid AND mp.org_id = NEW.org_id LIMIT 1),
    'Member'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_set_message_sender ON public.messages;
CREATE TRIGGER trg_set_message_sender
  BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.set_message_sender();
