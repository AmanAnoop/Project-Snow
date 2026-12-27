-- 370: charge every member once (#293). Needs nothing newer than 361. Safe to run twice.
--
-- charge_members looks for the same charge, counts the members and charges
-- them in one step. One charge at a time for each chapter, so two phones at the
-- same moment can't both find nothing and both charge.
--   * The same form sent twice (p_id) answers what the first one did.
--   * The same name, amount and due date within ten minutes charges nobody and
--     says which charge it was. Sending that charge's id (p_again_after) is a
--     yes to charging again. It stops counting as soon as there is a newer one.
--   * A count other than the one shown charges nobody.
-- For people who may charge members, by role or seat.
CREATE OR REPLACE FUNCTION public.charge_members(
  p_id uuid, p_org_id uuid, p_title text, p_amount numeric, p_category text, p_due_date date DEFAULT NULL, p_late_fee numeric DEFAULT 0,
  p_recurring_interval text DEFAULT NULL, p_expected_count integer DEFAULT NULL, p_again_after uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_item public.payment_items;
  v_members uuid[];
BEGIN
  IF NOT public.has_permission(p_org_id, 'manage_payments') THEN
    RAISE EXCEPTION 'You can''t charge members in this chapter.' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR coalesce(btrim(p_title), '') = '' OR p_amount IS NULL OR p_amount < 0.01 OR p_amount > 1000000 THEN
    RAISE EXCEPTION 'A charge needs a name and an amount.' USING ERRCODE = '22023';
  END IF;
  p_amount := round(p_amount, 2);
  PERFORM pg_advisory_xact_lock(hashtextextended('charge_members:' || p_org_id, 0));

  SELECT * INTO v_item FROM public.payment_items i WHERE i.id = p_id;
  IF FOUND THEN
    IF v_item.org_id <> p_org_id THEN RAISE EXCEPTION 'Refresh and start this charge again.' USING ERRCODE = 'P0001'; END IF;
    IF v_item.title <> p_title OR v_item.amount <> p_amount OR v_item.due_date IS DISTINCT FROM p_due_date THEN
      RAISE EXCEPTION 'Members were already charged $% for "%". Refresh to see it before charging again.', v_item.amount, v_item.title USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('result', 'repeated', 'item', to_jsonb(v_item), 'members', (SELECT count(*) FROM public.payments p WHERE p.payment_item_id = p_id));
  END IF;

  SELECT * INTO v_item FROM public.payment_items i
  WHERE i.org_id = p_org_id AND i.title = p_title AND i.amount = p_amount AND i.due_date IS NOT DISTINCT FROM p_due_date
    AND i.created_at > clock_timestamp() - interval '10 minutes'
  ORDER BY i.created_at DESC, i.id LIMIT 1;
  IF FOUND AND v_item.id IS DISTINCT FROM p_again_after THEN
    RETURN jsonb_build_object('result', 'just_charged', 'item_id', v_item.id);
  END IF;

  -- One read, so the number that is checked is the number that is charged.
  SELECT coalesce(array_agg(m.id), '{}') INTO v_members FROM public.member_profiles m
  WHERE m.org_id = p_org_id AND m.membership_status IN ('active', 'new_member');
  IF p_expected_count IS NOT NULL AND p_expected_count <> cardinality(v_members) THEN
    RETURN jsonb_build_object('result', 'count_changed', 'members', cardinality(v_members));
  END IF;

  -- created_at is the moment inside the lock, so the newest charge is always the last one made.
  -- The first cycle of a repeating charge is billed right here: last_recurring_at keeps the nightly job from billing it again.
  INSERT INTO public.payment_items (id, org_id, title, amount, category, due_date, recurring, recurring_interval, last_recurring_at, created_at)
  VALUES (p_id, p_org_id, p_title, p_amount, coalesce(p_category, 'dues'), p_due_date, p_recurring_interval IS NOT NULL, p_recurring_interval,
    CASE WHEN p_recurring_interval IS NOT NULL THEN clock_timestamp() END, clock_timestamp())
  RETURNING * INTO v_item;
  INSERT INTO public.payments (org_id, member_id, payment_item_id, amount, paid_amount, status, due_date, late_fee)
  SELECT p_org_id, m, p_id, p_amount, 0, 'pending', p_due_date, greatest(coalesce(p_late_fee, 0), 0) FROM unnest(v_members) m;
  RETURN jsonb_build_object('result', 'charged', 'item', to_jsonb(v_item), 'members', cardinality(v_members));
END;
$$;

REVOKE ALL ON FUNCTION public.charge_members(uuid, uuid, text, numeric, text, date, numeric, text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.charge_members(uuid, uuid, text, numeric, text, date, numeric, text, integer, uuid) TO authenticated;
