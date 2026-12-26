-- 296: a month of rent stays held while any charge for it remains.
--
-- Before 288 a member could be charged twice for one month, in two rooms. Both
-- charges stayed and the first one holds the month. When an officer deletes
-- that one, or moves it to another month or person, the month looked free and
-- the next run charged it again next to the charge that was left. Now the
-- charge that is left takes the month over. Safe to run twice.

CREATE OR REPLACE FUNCTION public.payments_pass_on_rent_months()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_month text;
  v_next record;
BEGIN
  IF OLD.member_id IS NULL OR OLD.rent_months IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.housing_rent_months h WHERE h.payment_id = OLD.id;
  END IF;
  -- Each month goes to the oldest charge left that covers it. Locking that
  -- charge first means one being deleted at this moment is passed over.
  FOR v_month IN SELECT DISTINCT m FROM unnest(OLD.rent_months) m ORDER BY m LOOP
    v_next := NULL;
    SELECT p.id, p.org_id INTO v_next FROM public.payments p
    WHERE p.member_id = OLD.member_id AND p.id <> OLD.id AND p.rent_period IS NOT NULL AND v_month = ANY (p.rent_months)
    ORDER BY p.created_at, p.id LIMIT 1
    FOR KEY SHARE;
    IF FOUND THEN
      INSERT INTO public.housing_rent_months (org_id, member_id, month, payment_id)
      VALUES (v_next.org_id, OLD.member_id, v_month, v_next.id)
      ON CONFLICT ON CONSTRAINT housing_rent_months_once DO NOTHING;
    END IF;
  END LOOP;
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

-- The function from 288 with one difference: when a charge is changed, the months
-- it already covered can stay with an older charge that holds them. Only months
-- being added have to be free. Without this, a charge that shares a month from
-- before 288 could never be changed, and the repair below would stop on it.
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
        IF TG_OP = 'UPDATE' THEN
          CONTINUE WHEN NEW.member_id IS NOT DISTINCT FROM OLD.member_id AND v_month = ANY (OLD.rent_months);
        END IF;
        RAISE EXCEPTION 'This member is already charged rent for %.', to_char(to_date(v_month, 'YYYY-MM'), 'FMMonth YYYY')
          USING ERRCODE = '23505';
      END;
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.payments_hold_rent_months() FROM PUBLIC, anon, authenticated;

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

-- ── Posting, when a room changes at the same moment ──────────
-- The app plans rent, then posts it. A charge may say what it was planned from
-- (seen: the stay's room, dates and rent, and the room's price). It is posted
-- only if that is still so. The rest are counted as changed, and the app plans
-- again. Changing a stay and posting its rent wait for each other.
CREATE OR REPLACE FUNCTION public.post_housing_rent(p_org_id uuid, p_item_id uuid, p_charges jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  c record;
  v_created int := 0;
  v_skipped int := 0;
  v_changed int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.payment_items i WHERE i.id = p_item_id AND i.org_id = p_org_id) THEN
    RAISE EXCEPTION 'That payment item is not in this chapter.' USING ERRCODE = '23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('housing_rent:' || p_org_id::text, 0));
  -- Every member first, then rooms, then stays: the order save_housing_stay
  -- (migration 289) takes them in, so the two never wait in a circle.
  PERFORM pg_advisory_xact_lock(hashtextextended('housing_stay:' || x.member_id::text, 0))
  FROM (SELECT DISTINCT member_id FROM jsonb_to_recordset(p_charges) AS q(member_id uuid) WHERE member_id IS NOT NULL ORDER BY member_id) x;
  PERFORM 1 FROM public.housing_rooms r
  WHERE r.id IN (SELECT a.room_id FROM public.housing_assignments a WHERE a.id IN (SELECT q.assignment_id FROM jsonb_to_recordset(p_charges) AS q(assignment_id uuid)))
  ORDER BY r.id FOR SHARE;
  PERFORM 1 FROM public.housing_assignments a
  WHERE a.id IN (SELECT q.assignment_id FROM jsonb_to_recordset(p_charges) AS q(assignment_id uuid))
  ORDER BY a.id FOR SHARE;

  FOR c IN SELECT * FROM jsonb_to_recordset(p_charges)
    AS x(member_id uuid, assignment_id uuid, period text, months text[], amount numeric, due_date date, notes text, seen jsonb)
  LOOP
    IF c.member_id IS NULL OR c.assignment_id IS NULL OR c.period IS NULL
       OR coalesce(cardinality(c.months), 0) = 0 OR c.amount IS NULL OR c.amount <= 0 THEN
      RAISE EXCEPTION 'A rent charge needs a member, a room, its months and an amount.' USING ERRCODE = '23514';
    END IF;
    IF jsonb_typeof(c.seen) = 'object' AND NOT EXISTS (
      SELECT 1 FROM public.housing_assignments a JOIN public.housing_rooms r ON r.id = a.room_id
      WHERE a.id = c.assignment_id AND a.member_id = c.member_id AND r.org_id = p_org_id
        AND a.room_id = (c.seen ->> 'room_id')::uuid
        AND a.move_in IS NOT DISTINCT FROM (c.seen ->> 'move_in')::date
        AND a.move_out IS NOT DISTINCT FROM (c.seen ->> 'move_out')::date
        AND a.rent_amount IS NOT DISTINCT FROM (c.seen ->> 'rent_amount')::numeric
        AND coalesce(a.rent_period, 'monthly') = coalesce(c.seen ->> 'rent_period', 'monthly')
        AND r.monthly_rent IS NOT DISTINCT FROM (c.seen ->> 'room_rent')::numeric
    ) THEN
      v_changed := v_changed + 1;
      CONTINUE;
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
  RETURN jsonb_build_object('created', v_created, 'skipped', v_skipped, 'changed', v_changed);
END;
$$;
REVOKE ALL ON FUNCTION public.post_housing_rent(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_housing_rent(uuid, uuid, jsonb) TO service_role;
