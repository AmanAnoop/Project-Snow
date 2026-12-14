-- 082: an officer marking a charge "overdue" counts, even before its due date.
--
-- 074 only counted a charge overdue once its due date had passed (or when it
-- had no due date and was marked overdue). An officer explicitly marking a
-- charge overdue was ignored, which broke the roster's payment status
-- (supabase/tests/database/03_derived_member_status.test.sql). Same rule as
-- lib/finance-ledger.ts: outstanding after credit AND (marked overdue OR past
-- due in the chapter's zone). Paid-off charges are never overdue.

CREATE OR REPLACE VIEW public.payment_balances
WITH (security_invoker = true) AS
WITH base AS (
  SELECT
    p.id,
    p.org_id,
    p.member_id,
    p.payment_item_id,
    p.status::text AS status,
    p.due_date,
    p.created_at,
    COALESCE(p.amount, 0)::numeric AS charged,
    COALESCE(p.paid_amount, 0)::numeric AS paid,
    GREATEST(COALESCE(p.amount, 0) - COALESCE(p.paid_amount, 0), 0)::numeric AS raw_open,
    GREATEST(COALESCE(p.paid_amount, 0) - COALESCE(p.amount, 0), 0)::numeric AS overpaid
  FROM public.payments p
  WHERE p.status::text NOT IN ('waived', 'refunded', 'cancelled')
),
credit AS (
  SELECT member_id, SUM(overpaid) AS credit
  FROM base
  WHERE member_id IS NOT NULL
  GROUP BY member_id
),
ordered AS (
  SELECT
    b.*,
    COALESCE(c.credit, 0) AS member_credit,
    SUM(b.raw_open) OVER (
      PARTITION BY b.member_id
      ORDER BY b.due_date NULLS LAST, b.created_at, b.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    ) AS cum_open
  FROM base b
  LEFT JOIN credit c ON c.member_id = b.member_id
),
applied AS (
  SELECT
    o.*,
    CASE WHEN o.member_id IS NULL THEN 0
         ELSE LEAST(o.raw_open, GREATEST(o.member_credit - (o.cum_open - o.raw_open), 0))
    END AS credit_applied
  FROM ordered o
)
SELECT
  a.id,
  a.org_id,
  a.member_id,
  a.payment_item_id,
  a.status,
  a.due_date,
  a.created_at,
  a.charged,
  a.paid,
  a.overpaid,
  a.credit_applied,
  (a.raw_open - a.credit_applied) AS outstanding,
  (
    (a.raw_open - a.credit_applied) > 0
    AND (
      a.status = 'overdue'
      OR (a.due_date IS NOT NULL AND a.due_date < (now() AT TIME ZONE COALESCE(o.timezone, 'America/Chicago'))::date)
    )
  ) AS is_overdue
FROM applied a
LEFT JOIN public.organizations o ON o.id = a.org_id;

-- Re-derive every member's payment status with the corrected rule.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT DISTINCT member_id FROM public.payments WHERE member_id IS NOT NULL LOOP
    PERFORM public.refresh_member_payment_status(r.member_id);
  END LOOP;
END $$;
