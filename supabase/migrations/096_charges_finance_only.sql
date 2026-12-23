-- 096: charges belong to finance officers.
--
-- The payments and payment_items rules used is_org_officer, so any of 20
-- officer roles could read every member's charges, add charges and delete
-- them, paid ones included. Now only finance officers (owner, president, vice
-- president, treasurer) add, change or delete. A member still reads their own.
-- Officers who raise charges as part of their job (trips, fines, rent) go
-- through the server, which checks their role first.
--
-- People who may see all dues without managing them (coach, captain, advisor)
-- read public.payment_charges (migration 097), which hides the parent link.
-- Additive and safe to run twice.

-- ── 1. Policies ──────────────────────────────────────────────
DO $$
DECLARE
  pol record;
BEGIN
  -- 077 and 084 renamed and merged these; drop whatever is there, because
  -- policies are OR-ed and one left behind would keep the hole open.
  FOR pol IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ('payments', 'payment_items')
      AND permissive = 'PERMISSIVE'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END;
$$;

CREATE POLICY payments_select ON public.payments FOR SELECT TO authenticated
  USING (
    public.is_org_finance_officer(org_id)
    OR (
      public.is_org_member(org_id)
      AND EXISTS (
        SELECT 1 FROM public.member_profiles mp
        WHERE mp.id = payments.member_id AND mp.user_id = (SELECT auth.uid())
      )
    )
  );
CREATE POLICY payments_finance_insert ON public.payments FOR INSERT TO authenticated
  WITH CHECK (public.is_org_finance_officer(org_id));
CREATE POLICY payments_finance_update ON public.payments FOR UPDATE TO authenticated
  USING (public.is_org_finance_officer(org_id))
  WITH CHECK (public.is_org_finance_officer(org_id));
CREATE POLICY payments_finance_delete ON public.payments FOR DELETE TO authenticated
  USING (public.is_org_finance_officer(org_id));

-- What a charge is for (title, category) stays readable by the chapter.
CREATE POLICY payment_items_select ON public.payment_items FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
CREATE POLICY payment_items_finance_insert ON public.payment_items FOR INSERT TO authenticated
  WITH CHECK (public.is_org_finance_officer(org_id));
CREATE POLICY payment_items_finance_update ON public.payment_items FOR UPDATE TO authenticated
  USING (public.is_org_finance_officer(org_id))
  WITH CHECK (public.is_org_finance_officer(org_id));
CREATE POLICY payment_items_finance_delete ON public.payment_items FOR DELETE TO authenticated
  USING (public.is_org_finance_officer(org_id));

-- ── 2. Deleting ──────────────────────────────────────────────
-- A charge with money recorded is a financial record and is never deleted
-- directly, by anyone. Deleting a roster entry also deletes its charges
-- without asking the policies above, so for signed-in people the same rules
-- are checked here too. Only the server removing a whole chapter or member
-- (a cascade, trigger depth above 1) is let through.
CREATE OR REPLACE FUNCTION public.protect_charge_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_end_user_session() AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  IF COALESCE(OLD.paid_amount, 0) <> 0
     OR OLD.paid_at IS NOT NULL
     OR OLD.status::text IN ('paid', 'partial', 'refunded') THEN
    RAISE EXCEPTION 'This charge has money recorded, so it can''t be deleted.'
      USING ERRCODE = 'P0001';
  END IF;
  IF public.is_end_user_session() AND NOT public.is_org_finance_officer(OLD.org_id) THEN
    RAISE EXCEPTION 'Only finance officers can delete a charge.'
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_charge_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS protect_charge_delete ON public.payments;
CREATE TRIGGER protect_charge_delete
  BEFORE DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.protect_charge_delete();
