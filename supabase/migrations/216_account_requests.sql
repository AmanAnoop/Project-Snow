-- 216: Leaving cleanly. A member can ask for their account to be deleted or
-- for a copy of their data. Each request goes to the owners of every chapter
-- they belong to. Nothing is ever deleted automatically: an owner handles the
-- request by hand and marks it done or declined. Financial records the chapter
-- must keep (dues, payments, reimbursements) stay either way.
--
-- Safe to run twice.

CREATE TABLE IF NOT EXISTS public.account_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('delete_account', 'export_data')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'declined', 'withdrawn')),
  details text,
  requester_name text NOT NULL DEFAULT '',
  requester_email text NOT NULL DEFAULT '',
  owner_note text,
  handled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  handled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_account_requests_open
  ON public.account_requests (user_id, org_id, kind) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_account_requests_org ON public.account_requests (org_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_account_requests_user ON public.account_requests (user_id);
CREATE INDEX IF NOT EXISTS idx_account_requests_handled_by ON public.account_requests (handled_by);

ALTER TABLE public.account_requests ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_org_owner(p_org_id uuid)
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
      AND om.role = 'owner'
  );
$$;
REVOKE ALL ON FUNCTION public.is_org_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_org_owner(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS account_requests_select ON public.account_requests;
CREATE POLICY account_requests_select ON public.account_requests
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_org_owner(org_id));
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.account_requests FROM anon, authenticated;

-- Signed-in person: ask. One open request of each kind per chapter.
CREATE OR REPLACE FUNCTION public.request_account_action(p_kind text, p_details text DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_name text;
  v_email text;
  v_org uuid;
  v_n int := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF p_kind NOT IN ('delete_account', 'export_data') THEN
    RAISE EXCEPTION 'unknown_request' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(nullif(btrim(pr.full_name), ''), ''), coalesce(u.email, '')
    INTO v_name, v_email
  FROM auth.users u LEFT JOIN public.profiles pr ON pr.id = u.id
  WHERE u.id = v_uid;

  FOR v_org IN
    SELECT om.org_id FROM public.org_members om
    WHERE om.user_id = v_uid AND om.status::text <> 'pending_invite'
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.account_requests r
      WHERE r.user_id = v_uid AND r.org_id = v_org AND r.kind = p_kind AND r.status = 'open'
    ) THEN
      INSERT INTO public.account_requests (user_id, org_id, kind, details, requester_name, requester_email)
      VALUES (v_uid, v_org, p_kind, nullif(left(btrim(coalesce(p_details, '')), 2000), ''), v_name, v_email);

      INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
      SELECT om.user_id, v_org, 'general',
             CASE WHEN p_kind = 'delete_account' THEN 'A member asked to delete their account'
                  ELSE 'A member asked for a copy of their data' END,
             left(coalesce(nullif(v_name, ''), 'A member') || ' sent a request. Nothing happens until you handle it.', 500),
             '/admin'
      FROM public.org_members om
      WHERE om.org_id = v_org AND om.role = 'owner'
        AND om.status::text NOT IN ('removed', 'pending_invite');
      v_n := v_n + 1;
    END IF;
  END LOOP;

  RETURN v_n;
END;
$$;

-- Signed-in person: take back an open request.
-- Returns false when there was no open request of theirs to take back.
DROP FUNCTION IF EXISTS public.withdraw_account_request(uuid);
CREATE FUNCTION public.withdraw_account_request(p_request_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH changed AS (
    UPDATE public.account_requests
       SET status = 'withdrawn', handled_at = now()
     WHERE id = p_request_id AND user_id = (SELECT auth.uid()) AND status = 'open'
    RETURNING id
  )
  SELECT EXISTS (SELECT 1 FROM changed);
$$;

-- Owner: mark a request done or declined, with an optional note to the member.
CREATE OR REPLACE FUNCTION public.handle_account_request(
  p_request_id uuid,
  p_status text,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req public.account_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_req FROM public.account_requests WHERE id = p_request_id FOR UPDATE;
  IF v_req.id IS NULL OR NOT public.is_org_owner(v_req.org_id) THEN
    RAISE EXCEPTION 'Request not found' USING ERRCODE = '42501';
  END IF;
  IF p_status NOT IN ('done', 'declined') THEN
    RAISE EXCEPTION 'unknown_status' USING ERRCODE = 'P0001';
  END IF;
  IF v_req.status <> 'open' THEN
    RAISE EXCEPTION 'request_already_handled' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.account_requests
     SET status = p_status, owner_note = nullif(left(btrim(coalesce(p_note, '')), 2000), ''),
         handled_by = (SELECT auth.uid()), handled_at = now()
   WHERE id = v_req.id;

  INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
  VALUES (v_req.user_id, v_req.org_id, 'general',
          CASE WHEN p_status = 'done' THEN 'Your request was handled' ELSE 'Your request was declined' END,
          left(coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'An owner of your chapter updated your request.'), 500),
          '/account');

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (v_req.org_id, (SELECT auth.uid()), 'account_request_' || p_status, 'account_requests',
          v_req.id::text, jsonb_build_object('kind', v_req.kind));
END;
$$;

REVOKE ALL ON FUNCTION public.request_account_action(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.withdraw_account_request(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.handle_account_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_account_action(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.withdraw_account_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.handle_account_request(uuid, text, text) TO authenticated;
