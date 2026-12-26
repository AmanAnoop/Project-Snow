-- 246: the overdue notice says what is left to pay.
--
-- Someone who paid $400 of $500 is told $100. A late fee is shown on the
-- payments page, as before. Safe to run twice.
CREATE OR REPLACE FUNCTION public.trg_notify_payment_overdue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_left numeric := NEW.amount - COALESCE(NEW.paid_amount, 0);
BEGIN
  IF NEW.status = 'overdue' AND OLD.status <> 'overdue' AND NEW.member_id IS NOT NULL AND v_left > 0 THEN
    PERFORM public.notify_member_user(
      NEW.member_id, NEW.org_id, 'payment_reminder',
      'Payment overdue',
      'You have $' || to_char(v_left, 'FM999,999,990.00') || ' left to pay, and it is now overdue. Please pay as soon as possible.',
      '/payments'
    );
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_notify_payment_overdue() FROM PUBLIC, anon, authenticated;
