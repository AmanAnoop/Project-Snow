-- 065: keep member_profiles.payment_status and attendance_rate true.
--
-- Both columns were written once at creation ('current', 100) and never
-- again, so the roster filter, dashboard, reports and the "unpaid" message
-- audience showed every member as paid up with perfect attendance.
-- They are now derived from payments and event check-ins. Idempotent.

-- ── Payment status ───────────────────────────────────────────
-- 'overdue' when the member has an unpaid balance that is past due,
-- otherwise 'current'.
CREATE OR REPLACE FUNCTION refresh_member_payment_status(p_member_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status TEXT;
BEGIN
  IF p_member_id IS NULL THEN
    RETURN;
  END IF;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM payments p
    WHERE p.member_id = p_member_id
      AND p.status::text IN ('pending', 'overdue', 'partial', 'failed')
      AND COALESCE(p.amount, 0) > COALESCE(p.paid_amount, 0)
      AND (p.status::text = 'overdue' OR (p.due_date IS NOT NULL AND p.due_date < CURRENT_DATE))
  ) THEN 'overdue' ELSE 'current' END INTO v_status;

  UPDATE member_profiles
  SET payment_status = v_status
  WHERE id = p_member_id AND payment_status IS DISTINCT FROM v_status;
END;
$$;

CREATE OR REPLACE FUNCTION trg_payments_refresh_member_status()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM refresh_member_payment_status(OLD.member_id);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND (TG_OP = 'INSERT' OR NEW.member_id IS DISTINCT FROM OLD.member_id) THEN
    PERFORM refresh_member_payment_status(NEW.member_id);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS payments_refresh_member_status ON payments;
CREATE TRIGGER payments_refresh_member_status
  AFTER INSERT OR DELETE OR UPDATE OF status, amount, paid_amount, due_date, member_id ON payments
  FOR EACH ROW EXECUTE FUNCTION trg_payments_refresh_member_status();

-- ── Attendance rate ──────────────────────────────────────────
-- Share of the chapter's tracked events (past 180 days, at least one
-- check-in recorded) that the member checked in to. 100 when nothing has
-- been tracked yet, so a new chapter does not start at zero.
CREATE OR REPLACE FUNCTION refresh_org_attendance_rates(p_org_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_org_id IS NULL THEN
    RETURN;
  END IF;
  WITH tracked AS (
    SELECT e.id
    FROM events e
    WHERE e.org_id = p_org_id
      AND e.starts_at <= now()
      AND e.starts_at > now() - interval '180 days'
      AND EXISTS (SELECT 1 FROM event_rsvps r WHERE r.event_id = e.id AND r.checked_in)
  ),
  total AS (SELECT count(*)::numeric AS n FROM tracked),
  attended AS (
    SELECT r.member_id, count(DISTINCT r.event_id)::numeric AS n
    FROM event_rsvps r
    JOIN tracked t ON t.id = r.event_id
    WHERE r.checked_in AND r.member_id IS NOT NULL
    GROUP BY r.member_id
  ),
  rates AS (
    SELECT mp.id,
      CASE WHEN total.n = 0 THEN 100
           ELSE LEAST(100, round(100 * COALESCE(a.n, 0) / total.n))::int END AS rate
    FROM member_profiles mp
    CROSS JOIN total
    LEFT JOIN attended a ON a.member_id = mp.id
    WHERE mp.org_id = p_org_id
  )
  UPDATE member_profiles mp
  SET attendance_rate = rates.rate
  FROM rates
  WHERE mp.id = rates.id AND mp.attendance_rate IS DISTINCT FROM rates.rate;
END;
$$;

CREATE OR REPLACE FUNCTION trg_rsvps_refresh_attendance()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_event UUID := COALESCE(NEW.event_id, OLD.event_id);
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.checked_in IS NOT DISTINCT FROM OLD.checked_in THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' AND NOT COALESCE(NEW.checked_in, false) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' AND NOT COALESCE(OLD.checked_in, false) THEN
    RETURN NULL;
  END IF;
  PERFORM refresh_org_attendance_rates((SELECT org_id FROM events WHERE id = v_event));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS rsvps_refresh_attendance ON event_rsvps;
CREATE TRIGGER rsvps_refresh_attendance
  AFTER INSERT OR UPDATE OR DELETE ON event_rsvps
  FOR EACH ROW EXECUTE FUNCTION trg_rsvps_refresh_attendance();

REVOKE ALL ON FUNCTION refresh_member_payment_status(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION refresh_org_attendance_rates(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION refresh_member_payment_status(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION refresh_org_attendance_rates(UUID) TO service_role;

-- ── Backfill ─────────────────────────────────────────────────
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT DISTINCT member_id FROM payments WHERE member_id IS NOT NULL LOOP
    PERFORM refresh_member_payment_status(r.member_id);
  END LOOP;
  FOR r IN SELECT DISTINCT e.org_id FROM events e JOIN event_rsvps x ON x.event_id = e.id WHERE x.checked_in LOOP
    PERFORM refresh_org_attendance_rates(r.org_id);
  END LOOP;
END $$;
