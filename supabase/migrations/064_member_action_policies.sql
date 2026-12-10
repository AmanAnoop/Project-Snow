-- 064: who may change what inside a chapter.
--
-- 063 closed access between chapters. This migration tightens what a signed-in
-- member can do inside their own chapter: chat rooms, points, RSVPs and
-- check-in, payments and reimbursements. Idempotent.

-- ── 1. Chat ──────────────────────────────────────────────────
-- The 062 policies on chat_room_members referred to chat_room_members, which
-- Postgres rejects as infinite recursion, and let any user add themselves to
-- any room. The message insert check compared a column with itself, so
-- membership of one room allowed posting in every room.

CREATE OR REPLACE FUNCTION is_chat_room_member(p_room_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM chat_room_members m
    JOIN chat_rooms r ON r.id = m.room_id
    WHERE m.room_id = p_room_id
      AND m.user_id = auth.uid()
      AND is_org_member(r.org_id)
  );
$$;

CREATE OR REPLACE FUNCTION can_post_in_chat_room(p_room_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM chat_room_members m
    JOIN chat_rooms r ON r.id = m.room_id
    WHERE m.room_id = p_room_id
      AND m.user_id = auth.uid()
      AND is_org_member(r.org_id)
      AND (m.timeout_until IS NULL OR m.timeout_until < now())
  );
$$;

-- May the caller add p_user_id to this room? Officers and the room's creator
-- can add active members of the same chapter; a DM only ever holds its pair.
CREATE OR REPLACE FUNCTION can_add_chat_room_member(p_room_id UUID, p_org_id UUID, p_user_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM chat_rooms r
    WHERE r.id = p_room_id
      AND r.org_id = p_org_id
      AND is_org_member(r.org_id)
      AND (r.created_by = auth.uid() OR is_org_officer(r.org_id))
      AND (r.room_type <> 'dm' OR p_user_id = ANY (r.dm_user_ids))
      AND EXISTS (
        SELECT 1 FROM org_members om
        WHERE om.org_id = r.org_id
          AND om.user_id = p_user_id
          AND om.status NOT IN ('removed', 'pending_invite')
      )
  );
$$;

REVOKE ALL ON FUNCTION is_chat_room_member(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION can_post_in_chat_room(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION can_add_chat_room_member(UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION is_chat_room_member(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION can_post_in_chat_room(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION can_add_chat_room_member(UUID, UUID, UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS chat_rooms_member_select ON chat_rooms;
DROP POLICY IF EXISTS chat_rooms_member_insert ON chat_rooms;
DROP POLICY IF EXISTS chat_rooms_officer_update ON chat_rooms;
DROP POLICY IF EXISTS chat_rooms_officer_delete ON chat_rooms;

-- The creator can read the room before the membership rows exist.
CREATE POLICY chat_rooms_member_select ON chat_rooms FOR SELECT
  USING (is_org_member(org_id) AND (created_by = auth.uid() OR is_chat_room_member(id)));
CREATE POLICY chat_rooms_member_insert ON chat_rooms FOR INSERT
  WITH CHECK (
    is_org_member(org_id)
    AND created_by = auth.uid()
    AND (room_type <> 'dm' OR auth.uid() = ANY (dm_user_ids))
  );
CREATE POLICY chat_rooms_officer_update ON chat_rooms FOR UPDATE
  USING (is_org_officer(org_id)) WITH CHECK (is_org_officer(org_id));
CREATE POLICY chat_rooms_officer_delete ON chat_rooms FOR DELETE
  USING (is_org_officer(org_id));

DROP POLICY IF EXISTS chat_room_members_select ON chat_room_members;
DROP POLICY IF EXISTS chat_room_members_manage ON chat_room_members;
DROP POLICY IF EXISTS chat_room_members_insert ON chat_room_members;
DROP POLICY IF EXISTS chat_room_members_update ON chat_room_members;
DROP POLICY IF EXISTS chat_room_members_delete ON chat_room_members;

CREATE POLICY chat_room_members_select ON chat_room_members FOR SELECT
  USING (is_chat_room_member(room_id) OR is_org_officer(org_id));
CREATE POLICY chat_room_members_insert ON chat_room_members FOR INSERT
  WITH CHECK (can_add_chat_room_member(room_id, org_id, user_id));
CREATE POLICY chat_room_members_update ON chat_room_members FOR UPDATE
  USING ((user_id = auth.uid() AND is_org_member(org_id)) OR is_org_officer(org_id))
  WITH CHECK ((user_id = auth.uid() AND is_org_member(org_id)) OR is_org_officer(org_id));
CREATE POLICY chat_room_members_delete ON chat_room_members FOR DELETE
  USING (user_id = auth.uid() OR is_org_officer(org_id));

-- A member can mute or pin their own row but cannot lift their own timeout
-- or move the row to another room, chapter or user.
CREATE OR REPLACE FUNCTION protect_chat_room_member_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_end_user_session() THEN
    RETURN NEW;
  END IF;
  IF NEW.room_id IS DISTINCT FROM OLD.room_id
     OR NEW.org_id IS DISTINCT FROM OLD.org_id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'chat membership cannot be moved' USING ERRCODE = '42501';
  END IF;
  IF NEW.timeout_until IS DISTINCT FROM OLD.timeout_until AND NOT is_org_officer(OLD.org_id) THEN
    RAISE EXCEPTION 'only officers can change a chat timeout' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_chat_room_member_fields ON chat_room_members;
CREATE TRIGGER protect_chat_room_member_fields
  BEFORE UPDATE ON chat_room_members
  FOR EACH ROW EXECUTE FUNCTION protect_chat_room_member_fields();

DROP POLICY IF EXISTS chat_messages_select ON chat_messages;
DROP POLICY IF EXISTS chat_messages_insert ON chat_messages;
DROP POLICY IF EXISTS chat_messages_update ON chat_messages;
DROP POLICY IF EXISTS chat_messages_delete_officer ON chat_messages;

CREATE POLICY chat_messages_select ON chat_messages FOR SELECT
  USING (is_chat_room_member(room_id));
CREATE POLICY chat_messages_insert ON chat_messages FOR INSERT
  WITH CHECK (
    sender_id = auth.uid()
    AND can_post_in_chat_room(room_id)
    AND EXISTS (SELECT 1 FROM chat_rooms r WHERE r.id = room_id AND r.org_id = chat_messages.org_id)
  );
CREATE POLICY chat_messages_update ON chat_messages FOR UPDATE
  USING ((sender_id = auth.uid() AND is_chat_room_member(room_id)) OR is_org_officer(org_id))
  WITH CHECK ((sender_id = auth.uid() AND is_chat_room_member(room_id)) OR is_org_officer(org_id));
CREATE POLICY chat_messages_delete_officer ON chat_messages FOR DELETE
  USING ((sender_id = auth.uid() AND is_chat_room_member(room_id)) OR is_org_officer(org_id));

DROP POLICY IF EXISTS chat_reactions_all ON chat_message_reactions;
DROP POLICY IF EXISTS chat_reactions_select ON chat_message_reactions;
DROP POLICY IF EXISTS chat_reactions_write ON chat_message_reactions;

CREATE POLICY chat_reactions_select ON chat_message_reactions FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM chat_messages msg
    WHERE msg.id = chat_message_reactions.message_id AND is_chat_room_member(msg.room_id)
  ));
CREATE POLICY chat_reactions_write ON chat_message_reactions FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM chat_messages msg
      WHERE msg.id = chat_message_reactions.message_id AND is_chat_room_member(msg.room_id)
    )
  );

DROP POLICY IF EXISTS chat_reads_all ON chat_message_reads;
CREATE POLICY chat_reads_all ON chat_message_reads FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM chat_messages msg
      WHERE msg.id = chat_message_reads.message_id AND is_chat_room_member(msg.room_id)
    )
  );

-- ── 2. Points ────────────────────────────────────────────────
-- member_point_entries was writable by every member, so anyone could award
-- themselves points. Members read; officers write. Check-in and task rewards
-- are written by the server after its own checks.

DROP POLICY IF EXISTS member_point_entries_org ON member_point_entries;
DROP POLICY IF EXISTS member_point_entries_select ON member_point_entries;
DROP POLICY IF EXISTS member_point_entries_officer_write ON member_point_entries;

CREATE POLICY member_point_entries_select ON member_point_entries FOR SELECT
  USING (is_org_member(org_id));
CREATE POLICY member_point_entries_officer_write ON member_point_entries FOR ALL
  USING (is_org_officer(org_id))
  WITH CHECK (
    is_org_officer(org_id)
    AND EXISTS (
      SELECT 1 FROM member_profiles mp
      WHERE mp.id = member_point_entries.member_id AND mp.org_id = member_point_entries.org_id
    )
  );

-- The 030 insert check compared mp.org_id with itself, so a request could be
-- filed against another chapter.
DROP POLICY IF EXISTS point_requests_member_insert ON point_requests;
CREATE POLICY point_requests_member_insert ON point_requests FOR INSERT
  WITH CHECK (
    status = 'pending'
    AND is_org_member(org_id)
    AND EXISTS (
      SELECT 1 FROM member_profiles mp
      WHERE mp.id = point_requests.member_id
        AND mp.user_id = auth.uid()
        AND mp.org_id = point_requests.org_id
    )
  );

DROP POLICY IF EXISTS point_requests_officer_update ON point_requests;
CREATE POLICY point_requests_officer_update ON point_requests FOR UPDATE
  USING (is_org_officer(org_id)) WITH CHECK (is_org_officer(org_id));

-- ── 3. RSVPs and check-in ────────────────────────────────────
-- event_rsvps had no UPDATE or DELETE policy, so changing an RSVP and every
-- check-in silently did nothing. Members manage their own RSVP; only officers
-- (or the server, after verifying a ticket) can mark someone checked in.

CREATE OR REPLACE FUNCTION event_org_id(p_event_id UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT org_id FROM events WHERE id = p_event_id;
$$;
REVOKE ALL ON FUNCTION event_org_id(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION event_org_id(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION is_own_member_profile(p_member_id UUID, p_org_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM member_profiles mp
    WHERE mp.id = p_member_id AND mp.org_id = p_org_id AND mp.user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION is_own_member_profile(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION is_own_member_profile(UUID, UUID) TO authenticated, service_role;

DROP POLICY IF EXISTS event_rsvps_member_write ON event_rsvps;
DROP POLICY IF EXISTS event_rsvps_insert ON event_rsvps;
DROP POLICY IF EXISTS event_rsvps_update ON event_rsvps;
DROP POLICY IF EXISTS event_rsvps_delete ON event_rsvps;

CREATE POLICY event_rsvps_insert ON event_rsvps FOR INSERT
  WITH CHECK (
    is_org_officer(event_org_id(event_id))
    OR (
      is_org_member(event_org_id(event_id))
      AND is_own_member_profile(member_id, event_org_id(event_id))
      AND (user_id IS NULL OR user_id = auth.uid())
    )
  );
CREATE POLICY event_rsvps_update ON event_rsvps FOR UPDATE
  USING (
    is_org_officer(event_org_id(event_id))
    OR (is_org_member(event_org_id(event_id)) AND is_own_member_profile(member_id, event_org_id(event_id)))
  )
  WITH CHECK (
    is_org_officer(event_org_id(event_id))
    OR (is_org_member(event_org_id(event_id)) AND is_own_member_profile(member_id, event_org_id(event_id)))
  );
CREATE POLICY event_rsvps_delete ON event_rsvps FOR DELETE
  USING (
    is_org_officer(event_org_id(event_id))
    OR (is_org_member(event_org_id(event_id)) AND is_own_member_profile(member_id, event_org_id(event_id)))
  );

CREATE OR REPLACE FUNCTION protect_event_rsvp_checkin()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_end_user_session() OR is_org_officer(event_org_id(NEW.event_id)) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.checked_in, false) OR NEW.checked_in_at IS NOT NULL THEN
      RAISE EXCEPTION 'check-in is recorded by an officer or a verified ticket' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.checked_in IS DISTINCT FROM OLD.checked_in
       OR NEW.checked_in_at IS DISTINCT FROM OLD.checked_in_at
       OR NEW.check_in_method IS DISTINCT FROM OLD.check_in_method
       OR NEW.event_id IS DISTINCT FROM OLD.event_id
       OR NEW.member_id IS DISTINCT FROM OLD.member_id THEN
      RAISE EXCEPTION 'check-in is recorded by an officer or a verified ticket' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_event_rsvp_checkin ON event_rsvps;
CREATE TRIGGER protect_event_rsvp_checkin
  BEFORE INSERT OR UPDATE ON event_rsvps
  FOR EACH ROW EXECUTE FUNCTION protect_event_rsvp_checkin();

-- ── 4. Payments ──────────────────────────────────────────────
-- Any officer role could mark any charge paid, including their own. Charges
-- can still be created by the officers whose modules raise them (travel,
-- housing), but only finance officers can record money as received.

CREATE OR REPLACE FUNCTION protect_payment_money_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_end_user_session() OR is_org_finance_officer(NEW.org_id) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.paid_amount, 0) <> 0
       OR NEW.status::text NOT IN ('pending', 'overdue')
       OR NEW.paid_at IS NOT NULL THEN
      RAISE EXCEPTION 'only finance officers can record a payment' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.paid_amount IS DISTINCT FROM OLD.paid_amount
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.org_id IS DISTINCT FROM OLD.org_id
       OR NEW.member_id IS DISTINCT FROM OLD.member_id THEN
      RAISE EXCEPTION 'only finance officers can change a payment' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_payment_money_fields ON payments;
CREATE TRIGGER protect_payment_money_fields
  BEFORE INSERT OR UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION protect_payment_money_fields();

-- ── 5. Reimbursements ────────────────────────────────────────
-- Any member could insert a request already marked approved or paid, and any
-- officer role could approve one, including their own.

DROP POLICY IF EXISTS reimbursements_member_insert ON reimbursements;
CREATE POLICY reimbursements_member_insert ON reimbursements FOR INSERT
  WITH CHECK (
    is_org_member(org_id)
    AND submitted_by = auth.uid()
    AND status::text IN ('submitted', 'pending')
    AND reviewed_by IS NULL
    AND paid_at IS NULL
    AND treasurer_approved_at IS NULL
    AND president_approved_at IS NULL
    AND advisor_approved_at IS NULL
  );

DROP POLICY IF EXISTS reimbursements_officer_update ON reimbursements;
CREATE POLICY reimbursements_officer_update ON reimbursements FOR UPDATE
  USING (
    (is_org_finance_officer(org_id) OR is_org_budget_editor(org_id) OR org_role(org_id) = 'advisor')
    AND submitted_by IS DISTINCT FROM auth.uid()
  )
  WITH CHECK (
    (is_org_finance_officer(org_id) OR is_org_budget_editor(org_id) OR org_role(org_id) = 'advisor')
    AND submitted_by IS DISTINCT FROM auth.uid()
  );

-- ── 6. Membership checks that ignored status ────────────────
-- These joined org_members directly, so a removed member kept access.

DROP POLICY IF EXISTS document_versions_org ON document_versions;
DROP POLICY IF EXISTS document_versions_insert ON document_versions;
DROP POLICY IF EXISTS document_versions_update ON document_versions;
CREATE POLICY document_versions_org ON document_versions FOR ALL
  USING (EXISTS (SELECT 1 FROM documents d WHERE d.id = document_versions.document_id AND is_org_member(d.org_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM documents d WHERE d.id = document_versions.document_id AND is_org_member(d.org_id)));

DROP POLICY IF EXISTS task_comments_org ON task_comments;
CREATE POLICY task_comments_org ON task_comments FOR ALL
  USING (EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_comments.task_id AND is_org_member(t.org_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM tasks t WHERE t.id = task_comments.task_id AND is_org_member(t.org_id)));
