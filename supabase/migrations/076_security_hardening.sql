-- 076: Supabase security advisor fixes.
-- Additive and re-runnable. Function bodies are unchanged apart from
-- schema-qualified names; behaviour is the same.
--
-- 1. search_path = '' on the 14 functions the linter flags as having a
--    mutable search path (function_search_path_mutable).
-- 2. No direct EXECUTE on trigger functions and server-only helpers for API
--    roles. Triggers still fire: Postgres checks EXECUTE on a trigger
--    function only when the trigger is created, not when it fires.
-- 3. RLS helper functions: anon can't call them; authenticated keeps EXECUTE
--    because RLS policies call them as the signed-in user (justified in
--    PLAN.md — they only answer questions about the caller).

-- ── 1. Fixed search_path ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$;

CREATE OR REPLACE FUNCTION public.payments_set_parent_pay_token()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.parent_pay_token IS NULL OR NEW.parent_pay_token = '' THEN
    NEW.parent_pay_token := replace(gen_random_uuid()::text, '-', '');
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_greekmatch_match()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.user_a_id IS DISTINCT FROM OLD.user_a_id
     OR NEW.user_b_id IS DISTINCT FROM OLD.user_b_id
     OR NEW.matched_at IS DISTINCT FROM OLD.matched_at THEN
    RAISE EXCEPTION 'The people on a match cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_scheduled_message(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_claimed uuid;
BEGIN
  UPDATE public.scheduled_messages
  SET status = 'sending'
  WHERE id = p_id AND status = 'scheduled' AND scheduled_for <= now()
  RETURNING id INTO v_claimed;
  RETURN v_claimed IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_announcement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
  SELECT om.user_id, NEW.org_id, 'general', NEW.title, NEW.body, '/feed'
  FROM public.org_members om
  WHERE om.org_id = NEW.org_id
    AND om.status NOT IN ('removed', 'pending_invite');
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_greekmatch()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
  VALUES
    (NEW.user_a_id, NULL, 'new_match', 'New match! 💚', 'You have a new GreekMatch. Start a conversation!', '/greekmatch/matches'),
    (NEW.user_b_id, NULL, 'new_match', 'New match! 💚', 'You have a new GreekMatch. Start a conversation!', '/greekmatch/matches');
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_greekmatch_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_recipient uuid;
BEGIN
  SELECT CASE WHEN m.user_a_id = NEW.sender_id THEN m.user_b_id ELSE m.user_a_id END
  INTO v_recipient
  FROM public.greekmatch_matches m WHERE m.id = NEW.match_id;

  IF v_recipient IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (v_recipient, NULL, 'match_message', 'New message', 'You have a new GreekMatch message.', '/greekmatch/matches');
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_interchapter_proposal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.notify_org_officers(
    NEW.target_org_id, 'interchapter_proposal',
    'New event proposal',
    'Another chapter proposed "' || NEW.event_name || '" with you.',
    '/interchapter'
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_payment_created()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.member_id IS NOT NULL AND NEW.status = 'pending' THEN
    PERFORM public.notify_member_user(
      NEW.member_id, NEW.org_id, 'payment_reminder',
      'New charge added',
      'A new charge of $' || NEW.amount || ' is due' ||
        COALESCE(' by ' || to_char(NEW.due_date, 'Mon DD'), '') || '.',
      '/payments'
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_payment_overdue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'overdue' AND OLD.status <> 'overdue' AND NEW.member_id IS NOT NULL THEN
    PERFORM public.notify_member_user(
      NEW.member_id, NEW.org_id, 'payment_reminder',
      'Payment overdue',
      'Your payment of $' || NEW.amount || ' is now overdue. Please pay as soon as possible.',
      '/payments'
    );
  END IF;
  RETURN NEW;
END;
$$;

-- Also stops notifying removed members and pending invites.
CREATE OR REPLACE FUNCTION public.trg_notify_photo_pending()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status = 'pending' THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    SELECT om.user_id, NEW.org_id, 'photo_approval',
      'Photo pending approval',
      'A new photo was uploaded and needs review.',
      '/social'
    FROM public.org_members om
    WHERE om.org_id = NEW.org_id
      AND om.status NOT IN ('removed', 'pending_invite')
      AND om.role IN ('owner', 'president', 'vice_president', 'social_chair', 'pr_chair');
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_reimbursement_status()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status <> OLD.status AND NEW.submitted_by IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (
      NEW.submitted_by, NEW.org_id, 'reimbursement_status',
      'Reimbursement ' || NEW.status,
      'Your reimbursement request for $' || NEW.amount || ' was ' || NEW.status || '.',
      '/reimbursements'
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_reimbursement_submitted()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.notify_org_officers(
    NEW.org_id, 'reimbursement_status',
    'New reimbursement request',
    COALESCE(NEW.submitted_by_name, 'A member') || ' requested $' || NEW.amount ||
      ' for ' || NEW.category || '.',
    '/reimbursements'
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_notify_task_assigned()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.assigned_to IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (
      NEW.assigned_to, NEW.org_id, 'task_due',
      'New task assigned: ' || NEW.title,
      COALESCE(NEW.description, 'You have a new task.') ||
        COALESCE(' Due ' || to_char(NEW.due_date, 'Mon DD') || '.', ''),
      '/tasks'
    );
  END IF;
  RETURN NEW;
END;
$$;

-- ── 2. No direct calls to trigger functions or server-only helpers ──────

DO $$
DECLARE
  r record;
BEGIN
  -- Every trigger function in public.
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prorettype = 'pg_catalog.trigger'::regtype
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
  END LOOP;

  -- Helpers only triggers and the service role call.
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('notify_member_user', 'notify_org_officers',
                        'reserve_ai_quota', 'reserve_sms_quota', 'end_impersonation_sessions')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;

  -- Signed-in API calls only (the user client claims scheduled messages; it
  -- runs as the caller, so RLS still applies).
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('claim_scheduled_message')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', r.sig);
  END LOOP;
END;
$$;

-- ── 3. Security-definer helpers: not for anonymous callers ──────────────
-- Every SECURITY DEFINER function in public that isn't a trigger loses anon
-- EXECUTE, except:
--   * the two that power public pages (event page, join page), and
--   * any function an RLS policy calls. Policies without a role apply to anon
--     too, and Postgres checks EXECUTE when it evaluates the policy, so
--     revoking those would turn "no rows" into a permission error on public
--     pages (donate, forms, join). They only answer questions about the
--     caller, so anon gets `false` from them. Justified in PLAN.md.
-- authenticated keeps EXECUTE: RLS policies and signed-in RPCs
-- (join_org_by_invite_code, create_onboarding_org, cast_governance_ballot,
-- org_finance_summary, org_metrics) need it.

DO $$
DECLARE
  r record;
  v_auth boolean;
  v_service boolean;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prosecdef
      AND p.prorettype <> 'pg_catalog.trigger'::regtype
      AND p.proname NOT IN ('get_public_event', 'get_public_org_by_join_slug')
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies pol
        WHERE (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '')) ~ ('\m' || p.proname || '\(')
      )
  LOOP
    -- Keep exactly who could call it before, minus anon: revoking PUBLIC
    -- would otherwise also remove signed-in access that came only via PUBLIC.
    v_auth := has_function_privilege('authenticated', r.sig::oid, 'EXECUTE');
    v_service := has_function_privilege('service_role', r.sig::oid, 'EXECUTE');
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', r.sig);
    IF v_auth THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', r.sig); END IF;
    IF v_service THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig); END IF;
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.get_public_event(uuid) IS
  'Public event page. Reviewed in 076: returns public-facing columns only; private events return nothing.';
