-- 317: a charge is overdue once its due date has ended in the chapter's own
-- time zone (organizations.timezone), like the shared totals (074, 097).
--
-- mark_overdue_charges(moment) is the nightly job's step: up to 200 charges at
-- a time, each compared with its own chapter's day. It replaces
-- mark_overdue_dues_batch(day) for the app; that one stays for older versions.
-- Server only. Safe to run twice.
CREATE OR REPLACE FUNCTION public.mark_overdue_charges(p_now timestamptz DEFAULT now())
RETURNS TABLE(marked integer, recipients jsonb) LANGUAGE sql SET search_path = '' AS $$
  WITH batch AS (
    SELECT p.id FROM public.payments AS p JOIN public.organizations AS o ON o.id = p.org_id
    WHERE p.status IN ('pending', 'partial')
      -- No zone is more than 14 hours ahead, so this only spares the clock work for charges far from due.
      AND p.due_date <= (p_now AT TIME ZONE 'UTC')::date
      AND p.due_date < (p_now AT TIME ZONE COALESCE(o.timezone, 'America/Chicago'))::date
    ORDER BY p.id LIMIT 200 FOR UPDATE OF p SKIP LOCKED
  ), changed AS (
    UPDATE public.payments AS p SET status = 'overdue'
    FROM batch AS b WHERE p.id = b.id
    RETURNING p.id, p.org_id, p.member_id
  ), people AS (
    -- The payment status trigger already writes the in-app notice in this transaction.
    -- The route uses these rows only for optional push delivery.
    SELECT m.user_id
    FROM changed AS c JOIN public.member_profiles AS m ON m.id = c.member_id
    JOIN public.org_members AS membership ON membership.org_id = c.org_id AND membership.user_id = m.user_id
    WHERE membership.status NOT IN ('removed', 'pending_invite')
  )
  SELECT (SELECT count(*)::integer FROM changed),
    COALESCE(jsonb_agg(jsonb_build_object('userId', user_id)), '[]'::jsonb)
  FROM people;
$$;
REVOKE ALL ON FUNCTION public.mark_overdue_charges(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_overdue_charges(timestamptz) TO service_role;

-- The function from 223 with one difference: the task to check a card payment
-- is due two days from the chapter's own today.
CREATE OR REPLACE FUNCTION public.report_payment_mismatch(p_org uuid, p_key text, p_detail text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_id uuid;
  v_user uuid;
  v_task uuid;
  v_resolved timestamptz;
BEGIN
  INSERT INTO public.payment_mismatches (org_id, mismatch_key, detail)
  VALUES (p_org, p_key, p_detail)
  ON CONFLICT (org_id, mismatch_key) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT m.id, m.resolved_at INTO v_id, v_resolved FROM public.payment_mismatches m
    WHERE m.org_id = p_org AND m.mismatch_key = p_key FOR UPDATE;
    UPDATE public.payment_mismatches SET last_seen_at = now(), detail = p_detail, resolved_at = NULL WHERE id = v_id;
    -- Still there from last night. One that was fixed and came back is a new task.
    IF v_resolved IS NULL THEN RETURN false; END IF;
  END IF;

  SELECT om.user_id INTO v_user FROM public.org_members om
  WHERE om.org_id = p_org AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
    AND om.role IN ('treasurer', 'president', 'owner')
  ORDER BY CASE om.role WHEN 'treasurer' THEN 0 WHEN 'president' THEN 1 ELSE 2 END, om.user_id
  LIMIT 1;

  INSERT INTO public.tasks (org_id, assigned_to, title, description, priority, due_date)
  VALUES (p_org, v_user, 'Check a card payment that does not match',
    'The nightly check found a difference between our records and the payment provider. Open Dues, then Card payment check, to see which one. Nothing was changed.',
    'high', public.org_today(p_org) + 2)
  RETURNING id INTO v_task;
  UPDATE public.payment_mismatches SET task_id = v_task WHERE id = v_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.report_payment_mismatch(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_payment_mismatch(uuid, text, text) TO service_role;
