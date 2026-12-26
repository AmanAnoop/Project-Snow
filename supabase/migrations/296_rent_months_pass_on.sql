-- 296: a month of rent stays held while any charge for it remains.
--
-- Before 288 a member could be charged twice for one month, in two rooms. Both
-- charges stayed and the first one holds the month. When an officer deletes
-- that one, or moves it to another month or person, the month looked free and
-- the next run charged it again next to the charge that was left. Now the
-- charge that is left takes the month over. Safe to run twice.

CREATE OR REPLACE FUNCTION public.payments_pass_on_rent_months()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.member_id IS NULL OR OLD.rent_months IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.housing_rent_months h WHERE h.payment_id = OLD.id;
  END IF;
  -- The oldest remaining charge first, one month at a time.
  INSERT INTO public.housing_rent_months (org_id, member_id, month, payment_id)
  SELECT DISTINCT ON (m.month) p.org_id, p.member_id, m.month, p.id
  FROM unnest(OLD.rent_months) AS m(month)
  JOIN public.payments p ON p.member_id = OLD.member_id AND p.id <> OLD.id
    AND p.rent_period IS NOT NULL AND m.month = ANY (p.rent_months)
  ORDER BY m.month, p.created_at, p.id
  ON CONFLICT ON CONSTRAINT housing_rent_months_once DO NOTHING;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.payments_pass_on_rent_months() FROM PUBLIC, anon, authenticated;

-- Named to run after payments_hold_rent_months_update, which frees the old months.
DROP TRIGGER IF EXISTS payments_pass_on_rent_months_delete ON public.payments;
CREATE TRIGGER payments_pass_on_rent_months_delete AFTER DELETE ON public.payments
  FOR EACH ROW WHEN (OLD.rent_period IS NOT NULL) EXECUTE FUNCTION public.payments_pass_on_rent_months();
DROP TRIGGER IF EXISTS payments_pass_on_rent_months_update ON public.payments;
CREATE TRIGGER payments_pass_on_rent_months_update AFTER UPDATE ON public.payments
  FOR EACH ROW WHEN (OLD.rent_period IS NOT NULL AND (NEW.rent_months IS DISTINCT FROM OLD.rent_months OR NEW.member_id IS DISTINCT FROM OLD.member_id))
  EXECUTE FUNCTION public.payments_pass_on_rent_months();

-- Months freed that way between 288 and this file: held again by the oldest
-- charge that covers them.
INSERT INTO public.housing_rent_months (org_id, member_id, month, payment_id)
SELECT p.org_id, p.member_id, m, p.id
FROM public.payments p, unnest(p.rent_months) m
WHERE p.member_id IS NOT NULL AND p.rent_period IS NOT NULL
ORDER BY p.created_at, p.id
ON CONFLICT ON CONSTRAINT housing_rent_months_once DO NOTHING;
