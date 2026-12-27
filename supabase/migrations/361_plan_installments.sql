-- 361: each installment of a payment plan is a record of its own (#324), so it
-- can be found and, later, paid by itself.
--
-- Plans are still written with their schedule. A trigger copies the schedule
-- here in the same save, so the two can't differ. Nothing is removed: the
-- schedule stays until no screen or route needs it. Safe to run twice.
CREATE TABLE IF NOT EXISTS public.payment_plan_installments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.payment_plans(id) ON DELETE CASCADE,
  installment integer NOT NULL CHECK (installment > 0),
  -- Empty only when an old plan never said.
  due_date date,
  -- Kept exactly as the plan has it, without rounding.
  amount numeric NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, installment)
);

-- Whoever may see the plan may see its installments (migration 083). Nobody
-- changes them directly.
ALTER TABLE public.payment_plan_installments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_plan_installments_select ON public.payment_plan_installments;
CREATE POLICY payment_plan_installments_select ON public.payment_plan_installments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.payment_plans p WHERE p.id = plan_id));
REVOKE ALL ON public.payment_plan_installments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payment_plan_installments TO authenticated;
GRANT ALL ON public.payment_plan_installments TO service_role;

-- An amount that isn't a number stops the save, so money is never dropped.
CREATE OR REPLACE FUNCTION public.copy_plan_installments(p_plan_id uuid, p_schedule jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.payment_plan_installments i
  WHERE i.plan_id = p_plan_id
    AND i.installment > CASE WHEN jsonb_typeof(p_schedule) = 'array' THEN jsonb_array_length(p_schedule) ELSE 0 END;
  INSERT INTO public.payment_plan_installments (plan_id, installment, due_date, amount, status)
  SELECT p_plan_id, s.n, left(nullif(s.item ->> 'due_date', ''), 10)::date, (s.item ->> 'amount')::numeric,
    CASE WHEN s.item ->> 'status' = 'paid' THEN 'paid' ELSE 'pending' END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_schedule) = 'array' THEN p_schedule ELSE '[]'::jsonb END) WITH ORDINALITY AS s(item, n)
  ON CONFLICT (plan_id, installment) DO UPDATE
    SET due_date = excluded.due_date, amount = excluded.amount, status = excluded.status;
$$;
REVOKE ALL ON FUNCTION public.copy_plan_installments(uuid, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_copy_plan_installments()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.copy_plan_installments(NEW.id, NEW.schedule);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_copy_plan_installments() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS payment_plans_copy_installments ON public.payment_plans;
CREATE TRIGGER payment_plans_copy_installments AFTER INSERT OR UPDATE OF schedule ON public.payment_plans
  FOR EACH ROW EXECUTE FUNCTION public.trg_copy_plan_installments();

-- Every plan there is today, then the check. A difference takes all of this back.
SELECT public.copy_plan_installments(id, schedule) FROM public.payment_plans;
DO $$
DECLARE v_wrong integer;
BEGIN
  SELECT count(*) INTO v_wrong
  FROM public.payment_plans p
  CROSS JOIN LATERAL (
    SELECT count(*) AS n, coalesce(sum((s.item ->> 'amount')::numeric), 0) AS total
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p.schedule) = 'array' THEN p.schedule ELSE '[]'::jsonb END) AS s(item)
  ) before
  CROSS JOIN LATERAL (
    SELECT count(*) AS n, coalesce(sum(i.amount), 0) AS total FROM public.payment_plan_installments i WHERE i.plan_id = p.id
  ) after
  WHERE before.n <> after.n OR before.total <> after.total;
  IF v_wrong > 0 THEN
    RAISE EXCEPTION '% payment plans have a different total after the copy. Nothing was changed.', v_wrong;
  END IF;
END;
$$;
