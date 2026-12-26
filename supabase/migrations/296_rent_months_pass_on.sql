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

-- Semester charges from before 288 for a term that ran past the standard
-- semester, such as December to May. 288 could only count them to the end of
-- the standard one. The end the chapter chose is in the log of that run. When
-- it isn't, a term that starts in the last month of a semester counts through
-- the next one. Months another charge already holds stay with that charge.
DO $$
DECLARE
  c record;
  l record;
  v_start date;
  v_standard date;
  v_end date;
  v_found date;
  v_more text[];
BEGIN
  FOR c IN
    SELECT p.id, p.org_id, p.member_id, p.rent_period, p.rent_months FROM public.payments p
    WHERE p.rent_period LIKE 'term:%' AND p.member_id IS NOT NULL AND cardinality(p.rent_months) > 0
  LOOP
    v_start := substr(c.rent_period, 6)::date;
    v_standard := make_date(extract(year FROM v_start)::int,
      CASE WHEN extract(month FROM v_start) <= 5 THEN 5 WHEN extract(month FROM v_start) <= 7 THEN 7 ELSE 12 END, 1);
    -- Only charges counted to the end of the standard semester; others say their own months.
    CONTINUE WHEN (SELECT max(m) FROM unnest(c.rent_months) m) <> to_char(v_standard, 'YYYY-MM');
    v_end := NULL;
    FOR l IN
      SELECT a.metadata -> 'term' ->> 'end' AS ends FROM public.audit_logs a
      WHERE a.org_id = c.org_id AND a.action = 'housing_rent_charges_created' AND a.metadata -> 'term' ->> 'start' = v_start::text
    LOOP
      BEGIN
        v_found := l.ends::date;
        IF v_found >= v_start AND v_found < v_start + interval '12 months' THEN v_end := greatest(v_end, v_found); END IF;
      EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN NULL;
      END;
    END LOOP;
    IF v_end IS NULL AND date_trunc('month', v_start) = v_standard THEN
      v_end := v_standard + CASE extract(month FROM v_standard)::int WHEN 5 THEN interval '2 months' ELSE interval '5 months' END;
    END IF;
    CONTINUE WHEN v_end IS NULL OR date_trunc('month', v_end) <= v_standard;
    SELECT array_agg(x.month ORDER BY x.month) INTO v_more
    FROM (SELECT to_char(g, 'YYYY-MM') AS month
          FROM generate_series((v_standard + interval '1 month')::timestamp, date_trunc('month', v_end::timestamp), interval '1 month') g) x
    WHERE NOT EXISTS (SELECT 1 FROM public.housing_rent_months h WHERE h.member_id = c.member_id AND h.month = x.month);
    IF v_more IS NOT NULL THEN
      UPDATE public.payments SET rent_months = c.rent_months || v_more WHERE id = c.id;
    END IF;
  END LOOP;
END;
$$;
