-- 288: a member is charged rent once for each month, and the charge says which.
--
-- payments.rent_months lists the months a rent charge covers. A semester charge
-- covers several, and which ones can't be worked out later from its amount,
-- because the room's price may have changed since.
-- housing_rent_months holds one row per member and month, so the database
-- refuses a second charge for a month, whoever posts it and however close
-- together. Deleting a charge frees its months.
--
-- Semester charges posted before this don't say which months they covered. They
-- count for the whole semester from the day that stay began, so nobody is
-- charged twice; an officer can charge a missing month by hand.
-- Safe to run twice.

ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS rent_months text[];
COMMENT ON COLUMN public.payments.rent_months IS 'The months ("2027-03") a rent charge covers. Filled in for every charge with a rent_period.';

CREATE TABLE IF NOT EXISTS public.housing_rent_months (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  CONSTRAINT housing_rent_months_once UNIQUE (member_id, month)
);
CREATE INDEX IF NOT EXISTS idx_housing_rent_months_payment ON public.housing_rent_months(payment_id);
CREATE INDEX IF NOT EXISTS idx_housing_rent_months_org ON public.housing_rent_months(org_id);
ALTER TABLE public.housing_rent_months ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.housing_rent_months FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.housing_rent_months TO service_role;
COMMENT ON TABLE public.housing_rent_months IS 'Server only. Kept by the trigger on payments: one row per member and month of rent.';

-- The months a charge covers when it doesn't say: its own month, or the
-- standard semester (January to May, June to July, August to December) from
-- p_from or its first day, whichever is later.
CREATE OR REPLACE FUNCTION public.default_rent_months(p_period text, p_from date DEFAULT NULL)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN p_period !~ '^term:' THEN ARRAY[p_period] ELSE ARRAY(
    SELECT to_char(m, 'YYYY-MM')
    FROM (SELECT substr(p_period, 6)::date AS first_day) t,
      generate_series(
        date_trunc('month', greatest(t.first_day, coalesce(p_from, t.first_day))::timestamp),
        make_date(extract(year FROM t.first_day)::int,
          CASE WHEN extract(month FROM t.first_day) <= 5 THEN 5 WHEN extract(month FROM t.first_day) <= 7 THEN 7 ELSE 12 END, 1)::timestamp,
        interval '1 month') m
    ORDER BY m
  ) END;
$$;
REVOKE ALL ON FUNCTION public.default_rent_months(text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.default_rent_months(text, date) TO service_role;

-- ── Charges already posted ───────────────────────────────────
UPDATE public.payments p
   SET rent_months = public.default_rent_months(p.rent_period, (
     -- A price set for the whole semester covers all of it. Room rent starts with the stay.
     SELECT ha.move_in FROM public.housing_assignments ha
     WHERE ha.id = p.housing_assignment_id AND ha.rent_amount IS NULL))
 WHERE p.rent_period IS NOT NULL AND p.rent_months IS NULL;
-- Months already charged twice keep both charges; the first one holds the month.
INSERT INTO public.housing_rent_months (org_id, member_id, month, payment_id)
SELECT p.org_id, p.member_id, m, p.id
FROM public.payments p, unnest(p.rent_months) m
WHERE p.member_id IS NOT NULL
ORDER BY p.created_at, p.id
ON CONFLICT DO NOTHING;

-- ── Every charge from now on ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.payments_fill_rent_months()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.rent_period IS NULL THEN
    NEW.rent_months := NULL;
  ELSIF NEW.rent_period !~ '^term:' OR coalesce(cardinality(NEW.rent_months), 0) = 0 THEN
    NEW.rent_months := public.default_rent_months(NEW.rent_period);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.payments_hold_rent_months()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_month text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM public.housing_rent_months WHERE payment_id = NEW.id;
  END IF;
  IF NEW.member_id IS NOT NULL THEN
    -- In order, so two charges for the same months wait for each other.
    FOR v_month IN SELECT DISTINCT m FROM unnest(NEW.rent_months) m ORDER BY m LOOP
      BEGIN
        INSERT INTO public.housing_rent_months (org_id, member_id, month, payment_id)
        VALUES (NEW.org_id, NEW.member_id, v_month, NEW.id);
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'This member is already charged rent for %.', to_char(to_date(v_month, 'YYYY-MM'), 'FMMonth YYYY')
          USING ERRCODE = '23505';
      END;
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.payments_fill_rent_months(), public.payments_hold_rent_months() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payments_fill_rent_months ON public.payments;
CREATE TRIGGER payments_fill_rent_months BEFORE INSERT OR UPDATE OF rent_period, rent_months ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.payments_fill_rent_months();
DROP TRIGGER IF EXISTS payments_hold_rent_months_insert ON public.payments;
CREATE TRIGGER payments_hold_rent_months_insert AFTER INSERT ON public.payments
  FOR EACH ROW WHEN (NEW.rent_period IS NOT NULL) EXECUTE FUNCTION public.payments_hold_rent_months();
DROP TRIGGER IF EXISTS payments_hold_rent_months_update ON public.payments;
CREATE TRIGGER payments_hold_rent_months_update AFTER UPDATE ON public.payments
  FOR EACH ROW WHEN (NEW.rent_months IS DISTINCT FROM OLD.rent_months OR (NEW.rent_period IS NOT NULL AND NEW.member_id IS DISTINCT FROM OLD.member_id))
  EXECUTE FUNCTION public.payments_hold_rent_months();

-- ── Posting a run ────────────────────────────────────────────
-- Writes each planned charge whose months are all free, and leaves out the
-- rest. One run for a chapter waits for the one before. Server only: the app
-- checks who may post rent first (lib/housing-rent.ts).
CREATE OR REPLACE FUNCTION public.post_housing_rent(p_org_id uuid, p_item_id uuid, p_charges jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  c record;
  v_created int := 0;
  v_skipped int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.payment_items i WHERE i.id = p_item_id AND i.org_id = p_org_id) THEN
    RAISE EXCEPTION 'That payment item is not in this chapter.' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('housing_rent:' || p_org_id::text, 0));
  FOR c IN SELECT * FROM jsonb_to_recordset(p_charges)
    AS x(member_id uuid, assignment_id uuid, period text, months text[], amount numeric, due_date date, notes text)
  LOOP
    IF c.member_id IS NULL OR c.assignment_id IS NULL OR c.period IS NULL
       OR coalesce(cardinality(c.months), 0) = 0 OR c.amount IS NULL OR c.amount <= 0 THEN
      RAISE EXCEPTION 'A rent charge needs a member, a room, its months and an amount.' USING ERRCODE = '23514';
    END IF;
    BEGIN
      INSERT INTO public.payments (org_id, member_id, payment_item_id, amount, paid_amount, status, due_date, notes,
        housing_assignment_id, rent_period, rent_months)
      VALUES (p_org_id, c.member_id, p_item_id, c.amount, 0, 'pending', c.due_date, c.notes, c.assignment_id, c.period, c.months);
      v_created := v_created + 1;
    EXCEPTION WHEN unique_violation THEN
      -- Someone charged one of these months first. The next run plans what is left.
      v_skipped := v_skipped + 1;
    END;
  END LOOP;
  RETURN jsonb_build_object('created', v_created, 'skipped', v_skipped);
END;
$$;
REVOKE ALL ON FUNCTION public.post_housing_rent(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_housing_rent(uuid, uuid, jsonb) TO service_role;
