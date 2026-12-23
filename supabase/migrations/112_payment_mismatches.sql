-- 112: the nightly comparison with the payment provider.
--
-- Each difference is written down once and becomes one task for the
-- treasurer. Nothing here changes any money. Additive and safe to run twice.

CREATE TABLE IF NOT EXISTS public.payment_mismatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- Names the one difference, so finding it again tomorrow adds nothing.
  mismatch_key text NOT NULL,
  detail text NOT NULL,
  task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  -- Set when a later check finds both sides agree.
  resolved_at timestamptz,
  UNIQUE (org_id, mismatch_key)
);
CREATE INDEX IF NOT EXISTS idx_payment_mismatches_task ON public.payment_mismatches(task_id);

ALTER TABLE public.payment_mismatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_mismatches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payment_mismatches TO authenticated;
GRANT ALL ON public.payment_mismatches TO service_role;
DROP POLICY IF EXISTS payment_mismatches_select ON public.payment_mismatches;
CREATE POLICY payment_mismatches_select ON public.payment_mismatches FOR SELECT TO authenticated
  USING (public.has_permission(org_id, 'manage_payments'));

-- Everyone in the chapter can read tasks, so the task says only that
-- something needs checking. The detail stays in the table above.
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
    'high', (now() AT TIME ZONE 'America/Los_Angeles')::date + 2)
  RETURNING id INTO v_task;
  UPDATE public.payment_mismatches SET task_id = v_task WHERE id = v_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.report_payment_mismatch(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_payment_mismatch(uuid, text, text) TO service_role;
