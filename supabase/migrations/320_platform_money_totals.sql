-- 320: money totals across every chapter, for the platform's own pages.
--
-- Added up in the database, so no row is left out however many there are.
-- Money received is what was really paid, part payments included and refunds
-- taken off. Server only: the admin routes check who is asking first.
-- Additive, safe to run twice.
CREATE OR REPLACE FUNCTION public.platform_money_totals()
RETURNS TABLE (payments_received numeric, donations_received numeric)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT
    (SELECT COALESCE(sum(p.paid_amount), 0) FROM public.payments p),
    (SELECT COALESCE(sum(d.amount), 0) FROM public.donations d);
$$;
REVOKE ALL ON FUNCTION public.platform_money_totals() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_money_totals() TO service_role;
