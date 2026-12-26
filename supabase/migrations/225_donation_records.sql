-- 225: a card donation is recorded in one step, once.
--
-- The app added the donation, added up the campaign and saved the total in
-- three steps. Two gifts at the same moment could each save a total without
-- the other. Here all of it is one transaction, and gifts to one campaign
-- wait for each other.
--
-- Old donations that are already in the table twice stay as they are, and
-- nothing here needs uq_donations_card_payment (migration 222 leaves that
-- index out where such rows exist). Server only. Additive, safe to run twice.

CREATE OR REPLACE FUNCTION public.record_card_donation(
  p_org uuid,
  p_campaign uuid,
  p_account text,
  p_checkout_id text,
  p_payment_ref text,
  p_amount_cents bigint,
  p_donor_name text,
  p_donor_email text,
  p_message text,
  p_anonymous boolean
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_recorded boolean := false;
  v_raised numeric;
BEGIN
  IF COALESCE(p_checkout_id, '') = '' OR COALESCE(p_account, '') = '' OR COALESCE(p_amount_cents, 0) <= 0 THEN
    RAISE EXCEPTION 'This donation is missing its payment details.' USING ERRCODE = 'P0001';
  END IF;

  -- The same payment twice waits here, whatever campaign it names. Always
  -- taken before the campaign, so two calls cannot block each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('donation:' || p_checkout_id, 0));
  -- Every gift to this campaign waits here until the one before is saved. The
  -- statements below then see it: each one reads what is committed by then.
  PERFORM 1 FROM public.philanthropy_campaigns c WHERE c.id = p_campaign AND c.org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This campaign does not belong to that chapter.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organizations o WHERE o.stripe_account_id = p_account AND o.id <> p_org) THEN
    RAISE EXCEPTION 'This donation was paid into another chapter''s account.' USING ERRCODE = 'P0001';
  END IF;

  -- Earlier versions saved the checkout's id when there was no payment id.
  IF NOT EXISTS (
    SELECT 1 FROM public.donations d WHERE d.stripe_payment_intent_id IN (p_checkout_id, NULLIF(p_payment_ref, ''))
  ) THEN
    INSERT INTO public.donations
      (campaign_id, org_id, donor_name, donor_email, amount, message, is_anonymous, stripe_payment_intent_id)
    VALUES
      (p_campaign, p_org, COALESCE(NULLIF(p_donor_name, ''), 'Guest'), NULLIF(p_donor_email, ''), p_amount_cents / 100.0,
       NULLIF(p_message, ''), COALESCE(p_anonymous, false), COALESCE(NULLIF(p_payment_ref, ''), p_checkout_id));
    INSERT INTO public.audit_logs (org_id, action, resource_type, resource_id, metadata)
    VALUES (p_org, 'donation_received', 'philanthropy_campaigns', p_campaign,
      jsonb_build_object('amount', p_amount_cents / 100.0, 'session_id', p_checkout_id, 'stripe', true));
    v_recorded := true;
  END IF;

  -- Added up again on a repeat too, which repairs a total left wrong before.
  SELECT COALESCE(sum(d.amount), 0) INTO v_raised FROM public.donations d WHERE d.campaign_id = p_campaign;
  UPDATE public.philanthropy_campaigns SET raised_amount = v_raised WHERE id = p_campaign;
  RETURN jsonb_build_object('recorded', v_recorded, 'raised', v_raised);
END;
$$;
REVOKE ALL ON FUNCTION public.record_card_donation(uuid, uuid, text, text, text, bigint, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_card_donation(uuid, uuid, text, text, text, bigint, text, text, text, boolean) TO service_role;
