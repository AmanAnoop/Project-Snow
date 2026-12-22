-- 097: seeing dues without managing them.
--
-- Coach, captain and advisor see all dues but do not manage them. They must
-- not get parent_pay_token (anyone holding it can open the parent payment
-- page) or parent_email, nor the notes (they can mention a hardship request),
-- receipt or Stripe ids. A row rule cannot hide a column, and taking the
-- column away from `authenticated` would break every "select *" on payments.
-- So the table itself stays with finance officers and the member concerned
-- (096), and everyone else reads this view.
--
-- The view runs with its owner's rights ON PURPOSE (the security advisor will
-- list it): the WHERE clause is its access rule, and it is read-only.
-- The shared totals (payment_balances, member_balances, org_finance_summary)
-- now read the view, so a coach's total is the whole team's, not zero.
-- Additive and safe to run twice.

-- True for people who may see every charge in the chapter. The app can call
-- it to decide whether to show a chapter-wide dues card.
CREATE OR REPLACE FUNCTION public.can_view_org_payments(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.org_members om
    WHERE om.org_id = p_org_id
      AND om.user_id = (SELECT auth.uid())
      AND om.status::text NOT IN ('removed', 'pending_invite')
      AND om.role IN ('owner', 'president', 'vice_president', 'treasurer', 'advisor', 'coach', 'captain')
  );
$$;
REVOKE ALL ON FUNCTION public.can_view_org_payments(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_org_payments(uuid) TO authenticated, service_role;

-- current_user is the person's API role when they query the view, and the
-- owner when a server-side function does (refresh_member_payment_status), so
-- those functions keep seeing every charge as they did before.
-- Columns are listed one by one: a new payments column stays out until added.
CREATE OR REPLACE VIEW public.payment_charges
WITH (security_barrier = true, security_invoker = false) AS
SELECT
  p.id,
  p.org_id,
  p.member_id,
  p.payment_item_id,
  p.amount,
  p.paid_amount,
  p.status,
  p.due_date,
  p.paid_at,
  CASE WHEN current_user IN ('postgres', 'service_role', 'supabase_admin')
         OR public.is_org_finance_officer(p.org_id)
         OR p.member_id IN (SELECT mp.id FROM public.member_profiles mp WHERE mp.user_id = (SELECT auth.uid()))
       THEN p.stripe_checkout_session_id END AS stripe_checkout_session_id,
  CASE WHEN current_user IN ('postgres', 'service_role', 'supabase_admin')
         OR public.is_org_finance_officer(p.org_id)
         OR p.member_id IN (SELECT mp.id FROM public.member_profiles mp WHERE mp.user_id = (SELECT auth.uid()))
       THEN p.stripe_payment_intent_id END AS stripe_payment_intent_id,
  CASE WHEN current_user IN ('postgres', 'service_role', 'supabase_admin')
         OR public.is_org_finance_officer(p.org_id)
         OR p.member_id IN (SELECT mp.id FROM public.member_profiles mp WHERE mp.user_id = (SELECT auth.uid()))
       THEN p.stripe_invoice_id END AS stripe_invoice_id,
  p.method,
  CASE WHEN current_user IN ('postgres', 'service_role', 'supabase_admin')
         OR public.is_org_finance_officer(p.org_id)
         OR p.member_id IN (SELECT mp.id FROM public.member_profiles mp WHERE mp.user_id = (SELECT auth.uid()))
       THEN p.notes END AS notes,
  CASE WHEN current_user IN ('postgres', 'service_role', 'supabase_admin')
         OR public.is_org_finance_officer(p.org_id)
         OR p.member_id IN (SELECT mp.id FROM public.member_profiles mp WHERE mp.user_id = (SELECT auth.uid()))
       THEN p.receipt_url END AS receipt_url,
  p.late_fee,
  p.created_at,
  p.updated_at,
  p.housing_assignment_id,
  p.rent_period,
  CASE WHEN current_user IN ('postgres', 'service_role', 'supabase_admin')
         OR public.is_org_finance_officer(p.org_id)
         OR p.member_id IN (SELECT mp.id FROM public.member_profiles mp WHERE mp.user_id = (SELECT auth.uid()))
       THEN p.parent_pay_token END AS parent_pay_token,
  CASE WHEN current_user IN ('postgres', 'service_role', 'supabase_admin')
         OR public.is_org_finance_officer(p.org_id)
         OR p.member_id IN (SELECT mp.id FROM public.member_profiles mp WHERE mp.user_id = (SELECT auth.uid()))
       THEN p.parent_email END AS parent_email
FROM public.payments p
WHERE current_user IN ('postgres', 'service_role', 'supabase_admin')
   OR public.can_view_org_payments(p.org_id)
   OR (
     public.is_org_member(p.org_id)
     AND p.member_id IN (SELECT mp.id FROM public.member_profiles mp WHERE mp.user_id = (SELECT auth.uid()))
   );

-- A simple view can be written through, and this one would skip the rules on
-- payments, so nobody gets more than SELECT.
REVOKE ALL ON public.payment_charges FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.payment_charges TO authenticated, service_role;

COMMENT ON VIEW public.payment_charges IS
  'Read-only charges for anyone allowed to see them: finance officers, coach, captain and advisor see the chapter, a member sees their own. The parent payment link and email, notes, receipt and Stripe ids are blank unless you manage payments or the charge is yours. Runs with owner rights on purpose; its WHERE clause is the access rule.';

-- Same definition as 082 (the latest); only the source changed from payments to the view.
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
  FROM public.payment_charges p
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
