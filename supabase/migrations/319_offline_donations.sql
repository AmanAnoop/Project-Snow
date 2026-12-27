-- 319: a cash or check donation is recorded in one step, like a card gift (225).
--
-- The gift and the campaign's total are saved together, and gifts to one
-- campaign, card or cash, wait for each other. A gift is taken only while the
-- campaign is open: from its start date to its end date, both included, in the
-- chapter's own time zone.
--
-- Server only: /api/philanthropy/donate checks who may record a gift first.
-- Additive, safe to run twice.
CREATE OR REPLACE FUNCTION public.record_offline_donation(
  p_org uuid,
  p_campaign uuid,
  p_recorded_by uuid,
  p_amount numeric,
  p_donor_name text,
  p_donor_email text,
  p_message text,
  p_anonymous boolean
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_campaign public.philanthropy_campaigns%ROWTYPE;
  v_today date := public.org_today(p_org);
  v_amount numeric := round(p_amount, 2);
  v_donation uuid;
  v_raised numeric;
BEGIN
  IF v_amount IS NULL OR v_amount = 'NaN' OR v_amount <= 0 OR v_amount > 100000 THEN
    RAISE EXCEPTION 'Enter an amount between $0.01 and $100,000.' USING ERRCODE = 'P0001';
  END IF;

  -- The same lock as record_card_donation(). The next gift sees this one.
  SELECT * INTO v_campaign FROM public.philanthropy_campaigns c WHERE c.id = p_campaign AND c.org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This campaign does not belong to that chapter.' USING ERRCODE = 'P0001';
  END IF;
  IF NOT COALESCE(v_campaign.is_active, false) OR v_campaign.end_date < v_today THEN
    RETURN jsonb_build_object('status', 'ended');
  ELSIF v_campaign.start_date > v_today THEN
    RETURN jsonb_build_object('status', 'scheduled');
  END IF;

  INSERT INTO public.donations (campaign_id, org_id, donor_name, donor_email, amount, message, is_anonymous)
  VALUES (p_campaign, p_org, CASE WHEN p_anonymous THEN 'Anonymous' ELSE COALESCE(NULLIF(btrim(p_donor_name), ''), 'Guest') END,
    NULLIF(btrim(p_donor_email), ''), v_amount, NULLIF(btrim(p_message), ''), COALESCE(p_anonymous, false))
  RETURNING id INTO v_donation;
  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (p_org, p_recorded_by, 'donation_received', 'philanthropy_campaigns', p_campaign,
    jsonb_build_object('amount', v_amount, 'donation_id', v_donation, 'offline', true));

  SELECT COALESCE(sum(d.amount), 0) INTO v_raised FROM public.donations d WHERE d.campaign_id = p_campaign;
  UPDATE public.philanthropy_campaigns SET raised_amount = v_raised WHERE id = p_campaign;
  RETURN jsonb_build_object('status', 'recorded', 'donation_id', v_donation, 'raised', v_raised);
END;
$$;
REVOKE ALL ON FUNCTION public.record_offline_donation(uuid, uuid, uuid, numeric, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_offline_donation(uuid, uuid, uuid, numeric, text, text, text, boolean) TO service_role;

COMMENT ON TABLE public.donations IS
  'Written only by the server: record_card_donation() for card gifts, record_offline_donation() for cash and checks.';
