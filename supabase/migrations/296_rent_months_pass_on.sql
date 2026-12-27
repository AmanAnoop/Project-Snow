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
-- before 288 could never be changed. A semester charge from before 288 that is
-- still waiting for its months may also be given one that is held already: both
-- were billed, and the first keeps holding it.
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
          CONTINUE WHEN NEW.member_id IS NOT DISTINCT FROM OLD.member_id AND (v_month = ANY (OLD.rent_months)
            OR EXISTS (SELECT 1 FROM public.housing_rent_checks k WHERE k.payment_id = NEW.id AND k.confirmed_at IS NULL));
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

-- ── Semester charges from before 288 ─────────────────────────
-- They don't say which months they cover, and 288 could only guess: the
-- standard semester. That is too short for December to May, and nothing at all
-- for a stay that began after the standard semester.
--
-- What the charge really covers is known when its own records agree:
--   * the run that made it, logged within two minutes after it with the same
--     first day and term name, says when the term ended. Other runs of the
--     chapter say nothing about this charge.
--   * the due date is the day the stay began, or the term's first day
--   * the amount is that many months at the room's price, or the set price
-- Then the charge gets those months, also a month another charge holds. Each
-- month still has one holder, and passes on when that charge is deleted.
--
-- When anything is missing or disagrees, 288's months stay as they are and the
-- charge waits for a person. Until its months are confirmed, no rent is posted
-- for that member from the term's first month through the twelfth.
-- This part runs once: the table is made here, and filled only then.
DO $$
DECLARE
  b record;
  l record;
  v_start date;
  v_ends date[];
  v_end date;
  v_last date;
  v_named boolean;
  v_months text[];
  v_why text;
BEGIN
  IF to_regclass('public.housing_rent_checks') IS NOT NULL THEN RETURN; END IF;

  CREATE TABLE public.housing_rent_checks (
    payment_id uuid PRIMARY KEY REFERENCES public.payments(id) ON DELETE CASCADE,
    org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    -- The months this charge could cover: a term is at most twelve.
    first_month text NOT NULL,
    last_month text NOT NULL,
    reason text NOT NULL,
    confirmed_at timestamptz
  );
  CREATE INDEX idx_housing_rent_checks_org ON public.housing_rent_checks(org_id);
  ALTER TABLE public.housing_rent_checks ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON public.housing_rent_checks FROM PUBLIC, anon, authenticated;
  GRANT SELECT ON public.housing_rent_checks TO service_role;
  COMMENT ON TABLE public.housing_rent_checks IS
    'Server only. Semester rent charges from before 288. Without confirmed_at, a person has to confirm the months (confirm_rent_months) before more rent is posted for that member.';

  INSERT INTO public.housing_rent_checks (payment_id, org_id, first_month, last_month, reason)
  SELECT p.id, p.org_id, to_char(substr(p.rent_period, 6)::date, 'YYYY-MM'),
    to_char(date_trunc('month', substr(p.rent_period, 6)::date::timestamp) + interval '11 months', 'YYYY-MM'), 'Not checked yet.'
  FROM public.payments p WHERE p.rent_period LIKE 'term:%';

  FOR b IN
    SELECT p.id, p.org_id, p.member_id, p.rent_period, p.rent_months, p.amount, p.due_date, p.notes, p.created_at,
      a.id AS stay_id, a.member_id AS stay_member, a.move_in, a.move_out, a.rent_amount, a.rent_period AS stay_period, r.monthly_rent
    FROM public.payments p
    LEFT JOIN public.housing_assignments a ON a.id = p.housing_assignment_id
    LEFT JOIN public.housing_rooms r ON r.id = a.room_id
    WHERE p.rent_period LIKE 'term:%'
    ORDER BY p.created_at, p.id
  LOOP
    v_start := substr(b.rent_period, 6)::date;
    v_ends := '{}';
    v_named := true;
    FOR l IN
      SELECT x.metadata -> 'term' ->> 'end' AS ends, x.metadata -> 'term' ->> 'label' AS label FROM public.audit_logs x
      WHERE x.org_id = b.org_id AND x.action = 'housing_rent_charges_created' AND x.metadata -> 'term' ->> 'start' = v_start::text
        AND x.created_at >= b.created_at AND x.created_at <= b.created_at + interval '2 minutes'
        AND x.metadata ->> 'created' IS DISTINCT FROM '0'
    LOOP
      BEGIN
        v_end := l.ends::date;
      EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN v_end := NULL;
      END;
      -- An end that can't be right counts as a run that disagrees.
      IF v_end IS NULL OR v_end < v_start OR v_end >= date_trunc('month', v_start::timestamp) + interval '12 months' THEN v_end := 'infinity'; END IF;
      IF NOT v_end = ANY (v_ends) THEN v_ends := v_ends || v_end; END IF;
      v_named := v_named AND coalesce(l.label, '') <> '' AND strpos(coalesce(b.notes, ''), l.label) > 0;
    END LOOP;

    v_months := NULL;
    v_why := CASE
      WHEN b.member_id IS NULL THEN 'The charge has no member.'
      WHEN b.stay_id IS NULL THEN 'The stay this charge was for is gone.'
      WHEN b.stay_member IS DISTINCT FROM b.member_id THEN 'The stay belongs to someone else.'
      WHEN b.stay_period IS DISTINCT FROM 'semester' THEN 'The stay is charged by the month now.'
      WHEN cardinality(v_ends) = 0 THEN 'The run that made this charge is not in the log.'
      WHEN cardinality(v_ends) > 1 THEN 'Runs that could have made this charge ended on different days.'
      WHEN v_ends[1] = 'infinity' THEN 'The log has no usable end date for the run.'
      WHEN NOT v_named THEN 'The charge and the log name different terms.'
      WHEN b.due_date IS DISTINCT FROM greatest(v_start, coalesce(b.move_in, v_start)) THEN 'The move-in date or the due date changed since.'
    END;
    IF v_why IS NULL THEN
      -- A set price covers the whole term. Room rent covers the stay.
      v_last := CASE WHEN b.rent_amount IS NOT NULL THEN v_ends[1] ELSE least(v_ends[1], coalesce(b.move_out, v_ends[1])) END;
      v_months := ARRAY(SELECT to_char(g, 'YYYY-MM') FROM generate_series(
        date_trunc('month', CASE WHEN b.rent_amount IS NOT NULL THEN v_start ELSE b.due_date END::timestamp),
        date_trunc('month', v_last::timestamp), interval '1 month') g ORDER BY g);
      v_why := CASE
        WHEN cardinality(v_months) = 0 THEN 'The stay ended before this charge began.'
        WHEN b.amount IS DISTINCT FROM coalesce(b.rent_amount, b.monthly_rent * cardinality(v_months)) THEN 'The amount does not match the price and the months.'
        WHEN NOT b.rent_months <@ v_months THEN 'It is counted for more months than the records show.'
      END;
    END IF;

    IF v_why IS NULL THEN
      IF v_months IS DISTINCT FROM b.rent_months THEN
        UPDATE public.payments SET rent_months = v_months WHERE id = b.id;
      END IF;
      UPDATE public.housing_rent_checks SET reason = 'The records agree.', confirmed_at = now() WHERE payment_id = b.id;
    ELSE
      UPDATE public.housing_rent_checks SET reason = v_why WHERE payment_id = b.id;
    END IF;
  END LOOP;
END;
$$;

-- A person has compared the charge with when the member really lived there.
-- Server only. The months may include one that another charge holds.
CREATE OR REPLACE FUNCTION public.confirm_rent_months(p_payment_id uuid, p_months text[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v public.housing_rent_checks;
  v_months text[] := ARRAY(SELECT DISTINCT m FROM unnest(p_months) m ORDER BY m);
BEGIN
  SELECT * INTO v FROM public.housing_rent_checks WHERE payment_id = p_payment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That charge is not waiting for its months.' USING ERRCODE = 'P0002'; END IF;
  -- One at a time with posting, which reads what is confirmed.
  PERFORM pg_advisory_xact_lock(hashtextextended('housing_rent:' || v.org_id::text, 0));
  IF cardinality(v_months) = 0 OR EXISTS (
    SELECT 1 FROM unnest(v_months) m WHERE m IS NULL OR m !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR m NOT BETWEEN v.first_month AND v.last_month
  ) THEN
    RAISE EXCEPTION 'Give the months this charge covers, from % to %.', v.first_month, v.last_month USING ERRCODE = '23514';
  END IF;
  -- Open again while it is saved, so a month another charge holds is accepted.
  UPDATE public.housing_rent_checks SET confirmed_at = NULL WHERE payment_id = p_payment_id;
  UPDATE public.payments SET rent_months = v_months WHERE id = p_payment_id;
  UPDATE public.housing_rent_checks SET reason = 'Confirmed by a person.', confirmed_at = now() WHERE payment_id = p_payment_id;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_rent_months(uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_rent_months(uuid, text[]) TO service_role;

-- ── Posting, when a room changes at the same moment ──────────
-- The app plans rent, then posts it. A charge may say what it was planned from
-- (seen: the stay's room, dates and rent, and the room's price). It is posted
-- only if that is still so. The rest are counted as changed, and the app plans
-- again. So are months an older charge may cover, until a person has confirmed
-- them. Changing a stay and posting its rent wait for each other.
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
    IF EXISTS (
      SELECT 1 FROM public.housing_rent_checks k JOIN public.payments p ON p.id = k.payment_id, unnest(c.months) m
      WHERE k.org_id = p_org_id AND p.member_id = c.member_id AND k.confirmed_at IS NULL AND m BETWEEN k.first_month AND k.last_month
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
