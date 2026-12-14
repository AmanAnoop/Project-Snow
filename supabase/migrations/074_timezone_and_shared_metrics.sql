-- 074: chapter time zone + one shared finance/metrics layer.
--
-- Every page used to add up dues on its own, so Home, Dues, Admin and Health
-- disagreed (228% collected, overdue 4 vs 2, overpayments never credited).
-- They now all read these views/RPCs. lib/finance-ledger.ts is the reference
-- implementation and is unit-tested; keep the two in step.
--
-- Additive and idempotent. Views are security_invoker, so the caller's RLS on
-- payments applies: officers see the whole chapter, members only themselves.

-- ── Time zone ────────────────────────────────────────────────
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'America/Chicago';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizations_timezone_valid') THEN
    ALTER TABLE public.organizations
      ADD CONSTRAINT organizations_timezone_valid
      CHECK (timezone ~ '^[A-Za-z0-9_+/-]{1,64}$' AND ('2000-01-01 00:00:00+00'::timestamptz AT TIME ZONE timezone) IS NOT NULL);
  END IF;
END $$;

COMMENT ON COLUMN public.organizations.timezone IS
  'IANA zone the chapter runs on. Decides "today", due dates and every displayed time (lib/datetime.ts).';

-- Today's date in a chapter's zone.
CREATE OR REPLACE FUNCTION public.org_today(p_org_id uuid)
RETURNS date
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT (now() AT TIME ZONE COALESCE(
    (SELECT o.timezone FROM public.organizations o WHERE o.id = p_org_id),
    'America/Chicago'))::date;
$$;

-- ── Per-charge balances (overpayment credit applied oldest-first) ──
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
      (a.due_date IS NOT NULL AND a.due_date < (now() AT TIME ZONE COALESCE(o.timezone, 'America/Chicago'))::date)
      OR (a.due_date IS NULL AND a.status = 'overdue')
    )
  ) AS is_overdue
FROM applied a
LEFT JOIN public.organizations o ON o.id = a.org_id;

COMMENT ON VIEW public.payment_balances IS
  'One row per live charge with overpayment credit applied (oldest due first). Source of truth for dues; mirrors lib/finance-ledger.ts.';

-- ── Per-member balances ──────────────────────────────────────
CREATE OR REPLACE VIEW public.member_balances
WITH (security_invoker = true) AS
SELECT
  b.org_id,
  b.member_id,
  SUM(b.charged) AS charged,
  SUM(b.paid) AS paid,
  SUM(b.overpaid) AS credit,
  SUM(b.credit_applied) AS credit_applied,
  SUM(b.overpaid) - SUM(b.credit_applied) AS credit_available,
  SUM(b.outstanding) AS outstanding,
  COALESCE(SUM(b.outstanding) FILTER (WHERE b.is_overdue), 0) AS overdue_amount,
  COUNT(*) FILTER (WHERE b.is_overdue) AS overdue_charges,
  MIN(b.due_date) FILTER (WHERE b.outstanding > 0) AS next_due_date
FROM public.payment_balances b
WHERE b.member_id IS NOT NULL
GROUP BY b.org_id, b.member_id;

COMMENT ON VIEW public.member_balances IS
  'What each member owes after credits. Read this instead of summing payments in a page.';

-- ── Chapter finance summary ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.org_finance_summary(p_org_id uuid)
RETURNS TABLE (
  charged numeric,
  collected numeric,
  outstanding numeric,
  overdue_amount numeric,
  overdue_charges bigint,
  members_owing bigint,
  members_overdue bigint,
  unapplied_credit numeric,
  collection_rate integer
)
LANGUAGE sql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH c AS (
    SELECT * FROM public.payment_balances WHERE org_id = p_org_id
  ),
  m AS (
    SELECT * FROM public.member_balances WHERE org_id = p_org_id
  )
  SELECT
    COALESCE((SELECT SUM(charged) FROM c), 0),
    COALESCE((SELECT SUM(charged) - SUM(outstanding) FROM c), 0),
    COALESCE((SELECT SUM(outstanding) FROM c), 0),
    COALESCE((SELECT SUM(outstanding) FROM c WHERE is_overdue), 0),
    (SELECT COUNT(*) FROM c WHERE is_overdue),
    (SELECT COUNT(*) FROM m WHERE outstanding > 0),
    (SELECT COUNT(*) FROM m WHERE overdue_amount > 0),
    COALESCE((SELECT SUM(credit_available) FROM m), 0),
    CASE WHEN COALESCE((SELECT SUM(charged) FROM c), 0) > 0
      THEN LEAST(100, ROUND(100 * (SELECT SUM(charged) - SUM(outstanding) FROM c) / (SELECT SUM(charged) FROM c)))::int
      ELSE NULL END;
$$;

-- ── Other shared counts ──────────────────────────────────────
-- One definition for counts several pages show. Roster = member_profiles not
-- removed and not still an unaccepted invite. Pending reimbursement = submitted or needs_info. NME progress uses
-- required modules only.
CREATE OR REPLACE FUNCTION public.org_metrics(p_org_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'roster_total', (SELECT COUNT(*) FROM public.member_profiles mp
                     WHERE mp.org_id = p_org_id AND mp.membership_status::text NOT IN ('removed', 'pending_invite')),
    'members_active', (SELECT COUNT(*) FROM public.member_profiles mp
                       WHERE mp.org_id = p_org_id AND mp.membership_status::text IN ('active', 'new_member')),
    'members_new', (SELECT COUNT(*) FROM public.member_profiles mp
                    WHERE mp.org_id = p_org_id AND mp.membership_status::text = 'new_member'),
    'members_alumni', (SELECT COUNT(*) FROM public.member_profiles mp
                       WHERE mp.org_id = p_org_id AND mp.membership_status::text = 'alumni'),
    'accounts_total', (SELECT COUNT(*) FROM public.org_members om
                       WHERE om.org_id = p_org_id AND om.status::text <> 'removed'),
    'reimbursements_pending', (SELECT COUNT(*) FROM public.reimbursements r
                               WHERE r.org_id = p_org_id AND r.status::text IN ('submitted', 'needs_info')),
    'reimbursements_pending_amount', (SELECT COALESCE(SUM(r.amount), 0) FROM public.reimbursements r
                                      WHERE r.org_id = p_org_id AND r.status::text IN ('submitted', 'needs_info')),
    'reimbursements_awaiting_payment', (SELECT COUNT(*) FROM public.reimbursements r
                                        WHERE r.org_id = p_org_id AND r.status::text = 'approved'),
    'tasks_open', (SELECT COUNT(*) FROM public.tasks t
                   WHERE t.org_id = p_org_id AND t.status::text NOT IN ('done', 'cancelled')),
    'tasks_done', (SELECT COUNT(*) FROM public.tasks t
                   WHERE t.org_id = p_org_id AND t.status::text = 'done'),
    'nme_required_modules', (SELECT COUNT(*) FROM public.nme_modules n
                             WHERE n.org_id = p_org_id AND n.is_required),
    'events_upcoming', (SELECT COUNT(*) FROM public.events e
                        WHERE e.org_id = p_org_id AND COALESCE(e.status, '') <> 'cancelled'
                          AND COALESCE(e.ends_at, e.starts_at + interval '4 hours') > now()),
    'today', public.org_today(p_org_id)
  );
$$;

-- Required NME modules a member has finished / still has to do.
CREATE OR REPLACE FUNCTION public.member_nme_progress(p_member_id uuid)
RETURNS TABLE (required_total bigint, required_done bigint, percent integer)
LANGUAGE sql STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH req AS (
    SELECT n.id FROM public.nme_modules n
    JOIN public.member_profiles mp ON mp.org_id = n.org_id
    WHERE mp.id = p_member_id AND n.is_required
  ),
  done AS (
    SELECT DISTINCT p.module_id FROM public.nme_progress p
    WHERE p.member_id = p_member_id AND p.completed AND p.module_id IN (SELECT id FROM req)
  )
  SELECT
    (SELECT COUNT(*) FROM req),
    (SELECT COUNT(*) FROM done),
    CASE WHEN (SELECT COUNT(*) FROM req) > 0
      THEN ROUND(100.0 * (SELECT COUNT(*) FROM done) / (SELECT COUNT(*) FROM req))::int
      ELSE NULL END;
$$;

REVOKE ALL ON FUNCTION public.org_finance_summary(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.org_metrics(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.member_nme_progress(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.org_today(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_finance_summary(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.org_metrics(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.member_nme_progress(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.org_today(uuid) TO authenticated, service_role;
REVOKE ALL ON public.payment_balances, public.member_balances FROM anon;
GRANT SELECT ON public.payment_balances, public.member_balances TO authenticated, service_role;

-- ── Member payment status follows the ledger ─────────────────
-- 'overdue' only when something is still owed after credits and past due in
-- the chapter's zone. Same rule as payment_balances.is_overdue.
CREATE OR REPLACE FUNCTION public.refresh_member_payment_status(p_member_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text;
BEGIN
  IF p_member_id IS NULL THEN
    RETURN;
  END IF;
  SELECT CASE WHEN COALESCE((
    SELECT mb.overdue_amount FROM public.member_balances mb WHERE mb.member_id = p_member_id
  ), 0) > 0 THEN 'overdue' ELSE 'current' END INTO v_status;

  UPDATE public.member_profiles
  SET payment_status = v_status
  WHERE id = p_member_id AND payment_status IS DISTINCT FROM v_status;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_member_payment_status(uuid) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT DISTINCT member_id FROM public.payments WHERE member_id IS NOT NULL LOOP
    PERFORM public.refresh_member_payment_status(r.member_id);
  END LOOP;
END $$;
