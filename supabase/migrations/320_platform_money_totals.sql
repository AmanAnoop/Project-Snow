-- 320: money received, for a chapter's budget and for the platform's own pages.
--
-- A charge's paid_amount is what was applied to it: refunds are taken off, and
-- a late fee is not in it. The late fee is on the receipt. So:
--
--   money received = applied to charges + late fees paid - late fees refunded
--
-- Both are added up in the database, so no row is left out however many there
-- are. Additive, safe to run twice.
--
-- budget_lines.synced_amount is what the budget sync last wrote on a line, and
-- actual_typed_at is when a person last typed one. The sync only ever changes
-- an amount it wrote itself. Both start empty: for amounts from before this,
-- the log each sync left (audit_logs, budget_synced) says what it wrote.
ALTER TABLE public.budget_lines ADD COLUMN IF NOT EXISTS synced_amount numeric(12,2);
COMMENT ON COLUMN public.budget_lines.synced_amount IS 'What the budget sync last wrote as the actual amount. Different from actual when someone has changed it since.';
ALTER TABLE public.budget_lines ADD COLUMN IF NOT EXISTS actual_typed_at timestamptz;
COMMENT ON COLUMN public.budget_lines.actual_typed_at IS 'When a person last typed the actual amount. The budget sync leaves such a line alone.';

-- Late fees a chapter has kept. For the people who see its budget or payments, and the server.
CREATE OR REPLACE FUNCTION public.org_late_fees_received(p_org_id uuid)
RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL
     AND NOT (public.has_permission(p_org_id, 'view_payments') OR public.has_permission(p_org_id, 'manage_payments') OR public.has_permission(p_org_id, 'manage_budget')) THEN
    RAISE EXCEPTION 'You don''t have permission to see this chapter''s money.' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT COALESCE(sum(CASE r.kind WHEN 'refund' THEN -r.late_fee_cents ELSE r.late_fee_cents END), 0) / 100.0
    FROM public.payment_receipts r
    -- A disputed payment still counts until it is refunded, like the charge it paid.
    WHERE r.org_id = p_org_id AND r.payment_id IS NOT NULL AND r.late_fee_cents > 0
      AND (r.status = 'cleared' OR (r.kind = 'payment' AND r.status = 'disputed')));
END;
$$;
REVOKE ALL ON FUNCTION public.org_late_fees_received(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.org_late_fees_received(uuid) TO authenticated, service_role;

-- Every chapter together. Server only: the admin routes check who is asking first.
CREATE OR REPLACE FUNCTION public.platform_money_totals()
RETURNS TABLE (applied_to_charges numeric, late_fees_received numeric, donations_received numeric)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT
    (SELECT COALESCE(sum(p.paid_amount), 0) FROM public.payments p),
    (SELECT COALESCE(sum(CASE r.kind WHEN 'refund' THEN -r.late_fee_cents ELSE r.late_fee_cents END), 0) / 100.0
     FROM public.payment_receipts r
     WHERE r.payment_id IS NOT NULL AND r.late_fee_cents > 0
       AND (r.status = 'cleared' OR (r.kind = 'payment' AND r.status = 'disputed'))),
    (SELECT COALESCE(sum(d.amount), 0) FROM public.donations d);
$$;
REVOKE ALL ON FUNCTION public.platform_money_totals() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_money_totals() TO service_role;
