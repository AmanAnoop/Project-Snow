-- 304: "Needs info" on a reimbursement is a short thread (#294).
--   * reimbursement_messages: what officers asked and what the requester
--     answered. Read by the requester and by people who can see chapter
--     payments. Nobody writes to it directly.
--   * An officer's question is saved by the same update that sends the request
--     back, whichever screen it came from.
--   * reply_to_reimbursement(): the requester answers, and the request goes
--     back for approval in the same step. Sent twice with one key, it is saved once.
-- Safe to run twice.
CREATE TABLE IF NOT EXISTS public.reimbursement_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  reimbursement_id uuid NOT NULL REFERENCES public.reimbursements(id) ON DELETE CASCADE,
  -- Empty when the account is gone, or for a question from before this table.
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  from_requester boolean NOT NULL DEFAULT false,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  client_key uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_reimbursement_messages_request ON public.reimbursement_messages (reimbursement_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reimbursement_messages_org ON public.reimbursement_messages (org_id);
CREATE INDEX IF NOT EXISTS idx_reimbursement_messages_author ON public.reimbursement_messages (author_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_reimbursement_messages_client_key
  ON public.reimbursement_messages (reimbursement_id, author_id, client_key) WHERE client_key IS NOT NULL;

ALTER TABLE public.reimbursement_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reimbursement_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.reimbursement_messages TO authenticated;
GRANT ALL ON public.reimbursement_messages TO service_role;

DROP POLICY IF EXISTS reimbursement_messages_select ON public.reimbursement_messages;
CREATE POLICY reimbursement_messages_select ON public.reimbursement_messages FOR SELECT TO authenticated
  USING (
    public.has_permission(org_id, 'view_payments')
    OR public.has_permission(org_id, 'manage_payments')
    OR public.has_permission(org_id, 'manage_budget')
    OR (public.is_active_org_member(org_id) AND EXISTS (
      SELECT 1 FROM public.reimbursements r
      WHERE r.id = reimbursement_messages.reimbursement_id AND r.submitted_by = (SELECT auth.uid())))
  );

-- ── An officer's question ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.reimbursements_keep_question()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.reimbursement_messages (org_id, reimbursement_id, author_id, body)
  VALUES (NEW.org_id, NEW.id, (SELECT auth.uid()), left(coalesce(nullif(btrim(NEW.rejection_reason), ''), 'More information needed'), 1000));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.reimbursements_keep_question() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reimbursements_keep_question ON public.reimbursements;
CREATE TRIGGER reimbursements_keep_question
  AFTER UPDATE ON public.reimbursements
  FOR EACH ROW
  WHEN (NEW.status = 'needs_info' AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.rejection_reason IS DISTINCT FROM NEW.rejection_reason))
  EXECUTE FUNCTION public.reimbursements_keep_question();

-- Requests waiting on an answer now start their thread with the question they have.
INSERT INTO public.reimbursement_messages (org_id, reimbursement_id, body, created_at)
SELECT r.org_id, r.id, left(btrim(r.rejection_reason), 1000), coalesce(r.updated_at, r.created_at, now())
FROM public.reimbursements r
WHERE r.status = 'needs_info' AND btrim(coalesce(r.rejection_reason, '')) <> ''
  AND NOT EXISTS (SELECT 1 FROM public.reimbursement_messages m WHERE m.reimbursement_id = r.id);

-- ── The requester's answer ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.reply_to_reimbursement(p_id uuid, p_body text, p_client_key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_me uuid := (SELECT auth.uid());
  v_request public.reimbursements%ROWTYPE;
  v_body text := btrim(coalesce(p_body, ''));
  v_asker uuid;
  v_sent text;
BEGIN
  SELECT * INTO v_request FROM public.reimbursements r WHERE r.id = p_id FOR UPDATE;
  IF v_me IS NULL OR NOT FOUND OR v_request.submitted_by IS DISTINCT FROM v_me
     OR NOT public.is_active_org_member(v_request.org_id) THEN
    RAISE EXCEPTION 'We couldn''t find that request.' USING ERRCODE = 'P0002';
  END IF;
  -- The same answer sent again, after a dropped connection.
  -- If it was edited in between, the first one stands and the caller is told.
  SELECT m.body INTO v_sent FROM public.reimbursement_messages m
  WHERE m.reimbursement_id = p_id AND m.author_id = v_me AND m.client_key = p_client_key;
  IF FOUND THEN
    RETURN jsonb_build_object('status', v_request.status, 'created', false, 'edited', v_sent IS DISTINCT FROM v_body);
  END IF;
  IF char_length(v_body) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Write an answer of up to 1,000 characters.' USING ERRCODE = '23514';
  END IF;
  IF v_request.status NOT IN ('needs_info', 'submitted') THEN
    RAISE EXCEPTION 'This request can no longer be changed.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.reimbursement_messages m WHERE m.reimbursement_id = p_id AND NOT m.from_requester) THEN
    RAISE EXCEPTION 'Nobody has asked about this request.' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM public.reimbursement_messages m WHERE m.reimbursement_id = p_id AND m.from_requester) >= 50 THEN
    RAISE EXCEPTION 'This thread is full. Message the treasurer instead.' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.reimbursement_messages (org_id, reimbursement_id, author_id, from_requester, body, client_key)
  VALUES (v_request.org_id, p_id, v_me, true, v_body, p_client_key);
  IF v_request.status = 'needs_info' THEN
    UPDATE public.reimbursements SET status = 'submitted' WHERE id = p_id;
  END IF;

  -- Tell whoever asked last, if their role can still open requests like this
  -- one. Otherwise tell the roles that manage payments. Seats can't hold these
  -- permissions, so the role says it all.
  SELECT m.author_id INTO v_asker FROM public.reimbursement_messages m
  JOIN public.org_members om ON om.org_id = m.org_id AND om.user_id = m.author_id
    AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
    AND public.membership_has_live_support_access(om.id)
    AND EXISTS (SELECT 1 FROM public.role_permissions rp WHERE rp.role = om.role::text AND rp.permission IN ('view_payments', 'manage_payments', 'manage_budget'))
  WHERE m.reimbursement_id = p_id AND NOT m.from_requester
  ORDER BY m.created_at DESC LIMIT 1;
  INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
  SELECT om.user_id, v_request.org_id, 'reimbursement_status', 'Answer on a reimbursement',
    coalesce(v_request.submitted_by_name, 'A member') || ' answered about $' || v_request.amount || ': ' || left(v_request.description, 80), '/reimbursements'
  FROM public.org_members om
  WHERE om.org_id = v_request.org_id AND om.user_id <> v_me
    AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
    AND public.membership_has_live_support_access(om.id)
    AND CASE WHEN v_asker IS NOT NULL THEN om.user_id = v_asker
      ELSE EXISTS (SELECT 1 FROM public.role_permissions rp WHERE rp.role = om.role::text AND rp.permission = 'manage_payments') END;

  RETURN jsonb_build_object('status', 'submitted', 'created', true);
END;
$$;
REVOKE ALL ON FUNCTION public.reply_to_reimbursement(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reply_to_reimbursement(uuid, text, uuid) TO authenticated;
