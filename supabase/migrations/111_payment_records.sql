-- 111: one place that records money, once.
--
--   payment_checkouts  one row per card or bank checkout page we opened
--   payment_receipts   one row per payment or refund, whatever the method
--
-- Money lands on a charge only through the functions below. Each locks the
-- rows it changes and leaves a receipt in the same step, so two notices for
-- one checkout, or a notice and the payer coming back, count once.
-- The functions are for the server only. Additive and safe to run twice.

-- ── Tables ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.payment_checkouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  purpose text NOT NULL DEFAULT 'dues' CHECK (purpose IN ('dues', 'rehearsal')),
  provider text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('test', 'live')),
  account_id text NOT NULL,
  checkout_id text,
  provider_payment_id text,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  late_fee_cents integer NOT NULL DEFAULT 0 CHECK (late_fee_cents >= 0 AND late_fee_cents <= amount_cents),
  status text NOT NULL DEFAULT 'creating'
    CHECK (status IN ('creating', 'open', 'processing', 'paid', 'failed', 'expired')),
  -- Paid beyond what was owed, to be sent back.
  excess_cents integer NOT NULL DEFAULT 0 CHECK (excess_cents >= 0),
  excess_settled_at timestamptz,
  -- Only for the $1 test.
  refund_id text,
  refunded_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  recorded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_checkouts_live_locked CHECK (mode <> 'live')
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_checkouts_provider_id
  ON public.payment_checkouts(provider, checkout_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_checkouts_provider_payment
  ON public.payment_checkouts(provider, provider_payment_id);
-- One page at a time per charge, and one $1 test at a time per chapter.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_checkouts_active_charge
  ON public.payment_checkouts(payment_id) WHERE status IN ('creating', 'open', 'processing');
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_checkouts_active_rehearsal
  ON public.payment_checkouts(org_id) WHERE purpose = 'rehearsal' AND status IN ('creating', 'open', 'processing');
CREATE INDEX IF NOT EXISTS idx_payment_checkouts_org ON public.payment_checkouts(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_checkouts_payment ON public.payment_checkouts(payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_checkouts_created_by ON public.payment_checkouts(created_by);

CREATE TABLE IF NOT EXISTS public.payment_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number bigint GENERATED ALWAYS AS IDENTITY,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  member_id uuid REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('payment', 'refund')),
  status text NOT NULL DEFAULT 'cleared' CHECK (status IN ('processing', 'cleared', 'failed', 'disputed')),
  method text NOT NULL,
  mode text CHECK (mode IN ('test', 'live')),
  -- What changed hands, and how much of it counts toward the charge (a late
  -- fee and an overpayment do not).
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  applied_cents bigint NOT NULL DEFAULT 0 CHECK (applied_cents >= 0 AND applied_cents <= amount_cents),
  late_fee_cents bigint NOT NULL DEFAULT 0 CHECK (late_fee_cents >= 0),
  payer_name text,
  charge_title text,
  checkout_ref uuid REFERENCES public.payment_checkouts(id) ON DELETE SET NULL,
  provider text,
  provider_payment_id text,
  provider_refund_id text,
  refund_of uuid REFERENCES public.payment_receipts(id) ON DELETE SET NULL,
  request_key text,
  note text,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_receipts_checkout
  ON public.payment_receipts(checkout_ref) WHERE kind = 'payment';
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_receipts_request ON public.payment_receipts(org_id, request_key);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_receipts_refund_in_flight
  ON public.payment_receipts(payment_id) WHERE kind = 'refund' AND status = 'processing';
CREATE INDEX IF NOT EXISTS idx_payment_receipts_payment ON public.payment_receipts(payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_org ON public.payment_receipts(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_member ON public.payment_receipts(member_id);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_checkout ON public.payment_receipts(checkout_ref);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_refund_of ON public.payment_receipts(refund_of);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_recorded_by ON public.payment_receipts(recorded_by);
CREATE INDEX IF NOT EXISTS idx_payment_receipts_provider ON public.payment_receipts(provider, provider_payment_id);

ALTER TABLE public.payment_checkouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_checkouts, public.payment_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payment_checkouts, public.payment_receipts TO authenticated;
GRANT ALL ON public.payment_checkouts, public.payment_receipts TO service_role;

DROP POLICY IF EXISTS payment_checkouts_select ON public.payment_checkouts;
CREATE POLICY payment_checkouts_select ON public.payment_checkouts FOR SELECT TO authenticated
  USING (
    public.has_permission(org_id, 'manage_payments')
    OR (
      public.is_org_member(org_id)
      AND EXISTS (
        SELECT 1 FROM public.payments p JOIN public.member_profiles mp ON mp.id = p.member_id
        WHERE p.id = payment_checkouts.payment_id AND mp.user_id = (SELECT auth.uid())
      )
    )
  );
DROP POLICY IF EXISTS payment_receipts_select ON public.payment_receipts;
CREATE POLICY payment_receipts_select ON public.payment_receipts FOR SELECT TO authenticated
  USING (
    public.has_permission(org_id, 'manage_payments')
    OR (
      public.is_org_member(org_id)
      AND EXISTS (
        SELECT 1 FROM public.member_profiles mp
        WHERE mp.id = payment_receipts.member_id AND mp.user_id = (SELECT auth.uid())
      )
    )
  );

-- A checkout may only pay into the chapter's own account.
CREATE OR REPLACE FUNCTION public.checkout_uses_own_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.organizations o WHERE o.id = NEW.org_id AND o.stripe_account_id = NEW.account_id
  ) OR EXISTS (
    SELECT 1 FROM public.organizations o WHERE o.id <> NEW.org_id AND o.stripe_account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'Card payments must go to this chapter''s own account.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.payment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.payments p WHERE p.id = NEW.payment_id AND p.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'That charge belongs to another chapter.' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.checkout_uses_own_account() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS checkout_uses_own_account ON public.payment_checkouts;
CREATE TRIGGER checkout_uses_own_account
  BEFORE INSERT OR UPDATE OF org_id, account_id ON public.payment_checkouts
  FOR EACH ROW EXECUTE FUNCTION public.checkout_uses_own_account();

-- ── Who and what a receipt is for ────────────────────────────
CREATE OR REPLACE FUNCTION public.payment_receipt_labels(p_payment uuid, OUT payer_name text, OUT charge_title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT mp.full_name, COALESCE(pi.title, 'Chapter payment')
  FROM public.payments p
  LEFT JOIN public.member_profiles mp ON mp.id = p.member_id
  LEFT JOIN public.payment_items pi ON pi.id = p.payment_item_id
  WHERE p.id = p_payment;
$$;

-- ── Card or bank payment ─────────────────────────────────────
-- Called by the provider's notice and when the payer comes back. Whoever is
-- first records it; everyone after gets recorded = false.
CREATE OR REPLACE FUNCTION public.record_checkout_payment(
  p_checkout uuid,
  p_checkout_id text,
  p_provider_payment_id text,
  p_amount_cents integer,
  p_receipt_url text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c public.payment_checkouts;
  p public.payments;
  v_label record;
  v_prior bigint;
  v_due bigint;
  v_toward bigint;
  v_excess bigint;
  v_fee bigint;
  v_new bigint;
BEGIN
  SELECT * INTO c FROM public.payment_checkouts WHERE id = p_checkout FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'We couldn''t find that checkout.' USING ERRCODE = 'P0002';
  END IF;
  IF c.checkout_id IS NOT NULL AND c.checkout_id IS DISTINCT FROM p_checkout_id THEN
    RAISE EXCEPTION 'This payment belongs to a different checkout.' USING ERRCODE = 'P0001';
  END IF;
  IF c.status = 'paid' THEN
    RETURN jsonb_build_object('recorded', false, 'org_id', c.org_id, 'payment_id', c.payment_id,
      'excess_cents', CASE WHEN c.excess_settled_at IS NULL THEN c.excess_cents ELSE 0 END);
  END IF;
  IF p_amount_cents IS DISTINCT FROM c.amount_cents THEN
    RAISE EXCEPTION 'The amount paid does not match the checkout.' USING ERRCODE = 'P0001';
  END IF;
  IF p_provider_payment_id IS NULL OR p_provider_payment_id = '' THEN
    RAISE EXCEPTION 'The payment has no reference.' USING ERRCODE = 'P0001';
  END IF;

  IF c.purpose = 'rehearsal' THEN
    UPDATE public.payment_checkouts
    SET status = 'paid', checkout_id = p_checkout_id, provider_payment_id = p_provider_payment_id,
        recorded_at = now(), updated_at = now()
    WHERE id = c.id;
    RETURN jsonb_build_object('recorded', true, 'org_id', c.org_id, 'payment_id', NULL, 'excess_cents', 0);
  END IF;

  SELECT * INTO p FROM public.payments WHERE id = c.payment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The charge for this payment no longer exists.' USING ERRCODE = 'P0002';
  END IF;

  v_prior := round(COALESCE(p.paid_amount, 0) * 100);
  -- A charge waived while the page was open is owed nothing more.
  v_due := CASE WHEN p.status::text = 'waived' THEN LEAST(v_prior, round(p.amount * 100)) ELSE round(p.amount * 100) END;
  v_toward := c.amount_cents - c.late_fee_cents;
  v_excess := LEAST(GREATEST(v_prior + v_toward - v_due, 0), v_toward);
  v_new := v_prior + v_toward - v_excess;
  v_fee := c.late_fee_cents;
  -- Nothing was owed any more, so the late fee was not owed either.
  IF v_excess = v_toward THEN
    v_excess := c.amount_cents;
    v_toward := c.amount_cents;
    v_fee := 0;
  END IF;

  UPDATE public.payments
  SET paid_amount = v_new / 100.0,
      status = CASE WHEN p.status::text = 'waived' THEN p.status
                    WHEN v_new >= v_due THEN 'paid'::public.payment_status
                    ELSE 'partial'::public.payment_status END,
      paid_at = CASE WHEN p.status::text <> 'waived' AND v_new >= v_due THEN COALESCE(p.paid_at, now()) ELSE p.paid_at END,
      -- The late fee is paid now, so the next payment does not ask for it again.
      late_fee = CASE WHEN v_fee > 0 THEN 0 ELSE p.late_fee END,
      method = 'stripe',
      stripe_checkout_session_id = p_checkout_id,
      stripe_payment_intent_id = p_provider_payment_id,
      receipt_url = COALESCE(p_receipt_url, p.receipt_url)
  WHERE id = p.id;

  SELECT * INTO v_label FROM public.payment_receipt_labels(p.id);
  INSERT INTO public.payment_receipts
    (org_id, payment_id, member_id, kind, status, method, mode, amount_cents, applied_cents, late_fee_cents,
     payer_name, charge_title, checkout_ref, provider, provider_payment_id)
  VALUES
    (p.org_id, p.id, p.member_id, 'payment', 'cleared', 'card', c.mode, c.amount_cents, v_toward - v_excess, v_fee,
     v_label.payer_name, v_label.charge_title, c.id, c.provider, p_provider_payment_id);

  INSERT INTO public.finance_transactions
    (org_id, source, external_id, occurred_at, amount, description, merchant_name, category_key,
     payment_id, member_id, status, pending_review, idempotency_key)
  VALUES
    (p.org_id, 'stripe', p_provider_payment_id, now(), c.amount_cents / 100.0,
     CASE WHEN c.mode = 'test' THEN 'Dues payment (test, no real money)' ELSE 'Dues payment' END,
     'Stripe — dues', 'dues_income', p.id, p.member_id, 'posted', false, 'stripe:pi:' || p_provider_payment_id)
  ON CONFLICT (org_id, idempotency_key) DO NOTHING;

  INSERT INTO public.audit_logs (org_id, action, resource_type, resource_id, metadata)
  VALUES (p.org_id, 'payment_received', 'payments', p.id,
    jsonb_build_object('amount', c.amount_cents, 'session_id', p_checkout_id, 'mode', c.mode));

  UPDATE public.payment_checkouts
  SET status = 'paid', checkout_id = p_checkout_id, provider_payment_id = p_provider_payment_id,
      excess_cents = v_excess, recorded_at = now(), updated_at = now()
  WHERE id = c.id;

  RETURN jsonb_build_object('recorded', true, 'org_id', p.org_id, 'payment_id', p.id, 'member_id', p.member_id,
    'excess_cents', v_excess);
END;
$$;

-- Notes that an overpayment was sent back. Once.
CREATE OR REPLACE FUNCTION public.settle_checkout_excess(p_checkout uuid, p_refund_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c public.payment_checkouts;
  r public.payment_receipts;
BEGIN
  SELECT * INTO c FROM public.payment_checkouts WHERE id = p_checkout FOR UPDATE;
  IF NOT FOUND OR c.status <> 'paid' OR c.excess_cents = 0 OR c.excess_settled_at IS NOT NULL THEN
    RETURN false;
  END IF;
  UPDATE public.payment_checkouts SET excess_settled_at = now(), updated_at = now() WHERE id = c.id;
  SELECT * INTO r FROM public.payment_receipts WHERE checkout_ref = c.id AND kind = 'payment';
  INSERT INTO public.payment_receipts
    (org_id, payment_id, member_id, kind, status, method, mode, amount_cents, applied_cents, payer_name, charge_title,
     checkout_ref, provider, provider_payment_id, provider_refund_id, refund_of, note)
  VALUES
    (c.org_id, c.payment_id, r.member_id, 'refund', 'cleared', 'card', c.mode, c.excess_cents, 0, r.payer_name, r.charge_title,
     c.id, c.provider, c.provider_payment_id, p_refund_id, r.id, 'Paid more than was owed');
  INSERT INTO public.finance_transactions
    (org_id, source, external_id, occurred_at, amount, description, merchant_name, category_key,
     payment_id, member_id, status, pending_review, idempotency_key)
  VALUES
    (c.org_id, 'stripe', p_refund_id, now(), -(c.excess_cents / 100.0), 'Overpayment sent back', 'Stripe — dues',
     'dues_income', c.payment_id, r.member_id, 'posted', false, 'stripe:overpay:' || c.id)
  ON CONFLICT (org_id, idempotency_key) DO NOTHING;
  INSERT INTO public.audit_logs (org_id, action, resource_type, resource_id, metadata)
  VALUES (c.org_id, 'payment_overpayment_refunded', 'payments', c.payment_id,
    jsonb_build_object('excess', c.excess_cents / 100.0, 'refund_id', p_refund_id));
  RETURN true;
END;
$$;

-- ── Cash, check and other payments logged by hand ────────────
CREATE OR REPLACE FUNCTION public.record_manual_payment(
  p_org uuid,
  p_payment uuid,
  p_amount_cents bigint,
  p_method text,
  p_note text,
  p_request_key text,
  p_actor uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  p public.payments;
  r public.payment_receipts;
  v_label record;
  v_new numeric;
BEGIN
  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RAISE EXCEPTION 'Enter an amount above $0.' USING ERRCODE = 'P0001';
  END IF;
  IF p_method IS NULL OR p_method NOT IN ('cash', 'check', 'venmo', 'zelle', 'other') THEN
    RAISE EXCEPTION 'Choose how the money was paid.' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO p FROM public.payments WHERE id = p_payment AND org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'We couldn''t find that charge.' USING ERRCODE = 'P0002';
  END IF;
  -- The same form sent twice (a double tap, a retry) is one payment.
  IF p_request_key IS NOT NULL THEN
    SELECT * INTO r FROM public.payment_receipts WHERE org_id = p_org AND request_key = p_request_key;
    IF FOUND THEN
      IF r.payment_id IS DISTINCT FROM p.id OR r.amount_cents <> p_amount_cents THEN
        RAISE EXCEPTION 'This payment was already logged with different details. Refresh and check it.' USING ERRCODE = 'P0001';
      END IF;
      RETURN jsonb_build_object('recorded', false, 'receipt_id', r.id, 'paid_amount', p.paid_amount, 'status', p.status);
    END IF;
  END IF;
  IF p.status::text = 'waived' THEN
    RAISE EXCEPTION 'This charge was waived, so no payment can be logged on it.' USING ERRCODE = 'P0001';
  END IF;

  v_new := COALESCE(p.paid_amount, 0) + p_amount_cents / 100.0;
  UPDATE public.payments
  SET paid_amount = v_new,
      status = CASE WHEN v_new >= p.amount THEN 'paid'::public.payment_status ELSE 'partial'::public.payment_status END,
      paid_at = CASE WHEN v_new >= p.amount THEN now() ELSE p.paid_at END,
      method = p_method,
      notes = COALESCE(NULLIF(btrim(p_note), ''), p.notes)
  WHERE id = p.id
  RETURNING * INTO p;

  SELECT * INTO v_label FROM public.payment_receipt_labels(p.id);
  INSERT INTO public.payment_receipts
    (org_id, payment_id, member_id, kind, status, method, amount_cents, applied_cents, payer_name, charge_title,
     request_key, note, recorded_by)
  VALUES
    (p.org_id, p.id, p.member_id, 'payment', 'cleared', p_method, p_amount_cents, p_amount_cents,
     v_label.payer_name, v_label.charge_title, p_request_key, NULLIF(btrim(p_note), ''), p_actor)
  RETURNING * INTO r;

  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (p.org_id, p_actor, 'manual_payment_logged', 'payments', p.id,
    jsonb_build_object('amount', p_amount_cents / 100.0, 'method', p_method, 'receipt_id', r.id));
  RETURN jsonb_build_object('recorded', true, 'receipt_id', r.id, 'paid_amount', p.paid_amount, 'status', p.status);
END;
$$;

-- ── Refunds ──────────────────────────────────────────────────
-- Two steps, so money is never sent back twice: the refund is written down
-- first, then the provider is asked using that row's id, then it is finished.
-- Asking again while one is unfinished returns the same row.
CREATE OR REPLACE FUNCTION public.start_payment_refund(
  p_org uuid,
  p_payment uuid,
  p_amount_cents bigint,
  p_card boolean,
  p_reason text,
  p_actor uuid,
  p_request_key text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  p public.payments;
  r public.payment_receipts;
  src public.payment_receipts;
  v_label record;
  v_max bigint;
  v_amount bigint;
  v_fee bigint := 0;
BEGIN
  SELECT * INTO p FROM public.payments WHERE id = p_payment AND org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'We couldn''t find that charge.' USING ERRCODE = 'P0002';
  END IF;
  -- The same form again (a retry, a second tab) is the same refund.
  IF p_request_key IS NOT NULL THEN
    SELECT * INTO r FROM public.payment_receipts
    WHERE org_id = p.org_id AND request_key = p_request_key AND payment_id = p.id AND kind = 'refund';
  END IF;
  IF r.id IS NULL THEN
    SELECT * INTO r FROM public.payment_receipts
    WHERE payment_id = p.id AND kind = 'refund' AND status = 'processing';
  END IF;
  IF r.id IS NOT NULL THEN
    RETURN jsonb_build_object('refund_id', r.id, 'amount_cents', r.amount_cents, 'mode', r.mode, 'provider', r.provider,
      'provider_payment_id', r.provider_payment_id, 'resumed', true);
  END IF;

  v_max := round(COALESCE(p.paid_amount, 0) * 100);
  IF p_card THEN
    -- The newest card payment on this charge with something left to send back.
    SELECT pr.* INTO src FROM public.payment_receipts pr
    WHERE pr.payment_id = p.id AND pr.kind = 'payment' AND pr.status = 'cleared'
      AND pr.provider_payment_id IS NOT NULL
      AND pr.applied_cents > COALESCE((SELECT sum(x.applied_cents) FROM public.payment_receipts x
                                       WHERE x.refund_of = pr.id AND x.kind = 'refund' AND x.status <> 'failed'), 0)
    ORDER BY pr.receipt_number DESC LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'There is no card payment left to refund on this charge.' USING ERRCODE = 'P0001';
    END IF;
    v_max := LEAST(v_max, src.applied_cents - COALESCE((SELECT sum(x.applied_cents) FROM public.payment_receipts x
                                       WHERE x.refund_of = src.id AND x.kind = 'refund' AND x.status <> 'failed'), 0));
  END IF;
  v_amount := LEAST(COALESCE(p_amount_cents, v_max), v_max);
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'There is nothing to refund on this charge.' USING ERRCODE = 'P0001';
  END IF;

  -- Sending back the rest of a card payment sends back its late fee too.
  IF p_card AND v_amount = src.applied_cents - COALESCE((SELECT sum(x.applied_cents) FROM public.payment_receipts x
                                       WHERE x.refund_of = src.id AND x.kind = 'refund' AND x.status <> 'failed'), 0) THEN
    v_fee := src.late_fee_cents;
  END IF;

  SELECT * INTO v_label FROM public.payment_receipt_labels(p.id);
  INSERT INTO public.payment_receipts
    (org_id, payment_id, member_id, kind, status, method, mode, amount_cents, applied_cents, payer_name, charge_title,
     provider, provider_payment_id, refund_of, note, recorded_by, late_fee_cents, request_key)
  VALUES
    (p.org_id, p.id, p.member_id, 'refund', 'processing', CASE WHEN p_card THEN 'card' ELSE 'other' END, src.mode,
     v_amount + v_fee, v_amount, v_label.payer_name, v_label.charge_title,
     src.provider, src.provider_payment_id, src.id, NULLIF(btrim(p_reason), ''), p_actor, v_fee, p_request_key)
  RETURNING * INTO r;
  RETURN jsonb_build_object('refund_id', r.id, 'amount_cents', r.amount_cents, 'mode', r.mode, 'provider', r.provider,
    'provider_payment_id', r.provider_payment_id, 'resumed', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_payment_refund(p_refund uuid, p_ok boolean, p_provider_refund_id text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_payment uuid;
  p public.payments;
  r public.payment_receipts;
  v_new numeric;
BEGIN
  SELECT payment_id INTO v_payment FROM public.payment_receipts WHERE id = p_refund AND kind = 'refund';
  -- The charge first, then the receipt: the same order as above.
  SELECT * INTO p FROM public.payments WHERE id = v_payment FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'We couldn''t find that refund.' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO r FROM public.payment_receipts WHERE id = p_refund FOR UPDATE;
  -- Finished already. A refund marked failed can still turn out to have gone through.
  IF r.status = 'cleared' OR (r.status = 'failed' AND NOT p_ok) THEN
    RETURN jsonb_build_object('id', p.id, 'paid_amount', p.paid_amount, 'status', p.status);
  END IF;
  IF NOT p_ok THEN
    UPDATE public.payment_receipts SET status = 'failed' WHERE id = r.id;
    RETURN jsonb_build_object('id', p.id, 'paid_amount', p.paid_amount, 'status', p.status);
  END IF;

  v_new := GREATEST(COALESCE(p.paid_amount, 0) - r.applied_cents / 100.0, 0);
  UPDATE public.payments
  SET paid_amount = v_new,
      status = CASE WHEN p.status::text = 'waived' THEN p.status
                    WHEN v_new <= 0 THEN 'refunded'::public.payment_status
                    WHEN v_new >= p.amount THEN 'paid'::public.payment_status
                    ELSE 'partial'::public.payment_status END,
      notes = CASE WHEN r.note IS NULL THEN 'Refunded by treasurer' ELSE 'Refund: ' || r.note END
  WHERE id = p.id
  RETURNING * INTO p;
  UPDATE public.payment_receipts SET status = 'cleared', provider_refund_id = p_provider_refund_id WHERE id = r.id;

  IF r.provider IS NOT NULL THEN
    INSERT INTO public.finance_transactions
      (org_id, source, external_id, occurred_at, amount, description, merchant_name, category_key,
       payment_id, member_id, status, pending_review, idempotency_key)
    VALUES
      (p.org_id, 'stripe', p_provider_refund_id, now(), -(r.amount_cents / 100.0), 'Dues refund', 'Stripe — dues',
       'dues_income', p.id, p.member_id, 'posted', false, 'stripe:refund:' || r.id)
    ON CONFLICT (org_id, idempotency_key) DO NOTHING;
  END IF;
  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (p.org_id, r.recorded_by, 'payment_refunded', 'payments', p.id,
    jsonb_build_object('refundAmount', r.amount_cents / 100.0, 'reason', r.note, 'card', r.provider IS NOT NULL, 'receipt_id', r.id));
  RETURN jsonb_build_object('id', p.id, 'paid_amount', p.paid_amount, 'status', p.status);
END;
$$;

REVOKE ALL ON FUNCTION public.payment_receipt_labels(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_checkout_payment(uuid, text, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_checkout_excess(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_manual_payment(uuid, uuid, bigint, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.start_payment_refund(uuid, uuid, bigint, boolean, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_payment_refund(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_receipt_labels(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_checkout_payment(uuid, text, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_checkout_excess(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_manual_payment(uuid, uuid, bigint, text, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.start_payment_refund(uuid, uuid, bigint, boolean, text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_payment_refund(uuid, boolean, text) TO service_role;

-- ── Receipts for money recorded before this migration ────────
INSERT INTO public.payment_receipts
  (org_id, payment_id, member_id, kind, status, method, amount_cents, applied_cents, payer_name, charge_title,
   provider, provider_payment_id, request_key, note, created_at)
SELECT p.org_id, p.id, p.member_id, 'payment', 'cleared',
  CASE WHEN p.stripe_payment_intent_id IS NOT NULL THEN 'card'
       WHEN p.method IN ('cash', 'check', 'venmo', 'zelle') THEN p.method ELSE 'other' END,
  round(p.paid_amount * 100), round(p.paid_amount * 100), mp.full_name, COALESCE(pi.title, 'Chapter payment'),
  CASE WHEN p.stripe_payment_intent_id IS NOT NULL THEN 'stripe' END, p.stripe_payment_intent_id,
  'earlier:' || p.id, 'Total paid before separate receipts were kept', COALESCE(p.paid_at, p.updated_at, now())
FROM public.payments p
LEFT JOIN public.member_profiles mp ON mp.id = p.member_id
LEFT JOIN public.payment_items pi ON pi.id = p.payment_item_id
WHERE round(p.paid_amount * 100) > 0
  AND NOT EXISTS (SELECT 1 FROM public.payment_receipts r WHERE r.payment_id = p.id)
ON CONFLICT (org_id, request_key) DO NOTHING;

-- ── Donations: one row per card payment ──────────────────────
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.donations WHERE stripe_payment_intent_id IS NOT NULL
    GROUP BY stripe_payment_intent_id HAVING count(*) > 1
  ) THEN
    RAISE WARNING 'Some card donations are recorded twice. Fix them, then add uq_donations_card_payment.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_donations_card_payment
      ON public.donations(stripe_payment_intent_id) WHERE stripe_payment_intent_id IS NOT NULL;
  END IF;
END;
$$;
