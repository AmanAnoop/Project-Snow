CREATE OR REPLACE FUNCTION public.post_recurring_dues(p_item uuid, p_now timestamptz)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  item public.payment_items%ROWTYPE;
  zone text;
  chapter_today date;
  last_billed date;
  anchor_day integer;
  next_cycle date;
  next_month date;
  inserted integer;
BEGIN
  SELECT * INTO item FROM public.payment_items WHERE id = p_item AND recurring FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT COALESCE(timezone, 'America/Chicago') INTO zone FROM public.organizations WHERE id = item.org_id;
  chapter_today := (p_now AT TIME ZONE zone)::date;
  last_billed := (COALESCE(item.last_recurring_at, item.created_at) AT TIME ZONE zone)::date;
  IF last_billed IS NULL THEN RETURN 0; END IF;

  -- For monthly dues, post the latest scheduled cycle that has started.
  -- Advance by the scheduled day even when the actual run was delayed.
  IF item.recurring_interval = 'monthly' THEN
    anchor_day := EXTRACT(DAY FROM (COALESCE(item.created_at, item.last_recurring_at) AT TIME ZONE zone)::date);
    next_month := date_trunc('month', chapter_today::timestamp)::date;
    next_cycle := next_month + LEAST(anchor_day, EXTRACT(DAY FROM (next_month + interval '1 month - 1 day'))::integer) - 1;
    IF next_cycle > chapter_today THEN
      next_month := (next_month - interval '1 month')::date;
      next_cycle := next_month + LEAST(anchor_day, EXTRACT(DAY FROM (next_month + interval '1 month - 1 day'))::integer) - 1;
    END IF;
    IF next_cycle <= last_billed THEN RETURN 0; END IF;
  ELSE
    next_cycle := last_billed + CASE item.recurring_interval WHEN 'weekly' THEN 7 WHEN 'annually' THEN 365 ELSE 120 END;
    IF chapter_today < next_cycle THEN RETURN 0; END IF;
  END IF;

  INSERT INTO public.payments (org_id, member_id, payment_item_id, amount, paid_amount, status, due_date)
  SELECT item.org_id, m.id, item.id, item.amount, 0, 'pending', chapter_today + 30
  FROM public.member_profiles AS m
  WHERE m.org_id = item.org_id AND m.membership_status IN ('active', 'new_member');
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted > 0 THEN
    UPDATE public.payment_items
    SET last_recurring_at = CASE WHEN item.recurring_interval = 'monthly'
      THEN next_cycle::timestamp AT TIME ZONE zone ELSE p_now END
    WHERE id = item.id;
  END IF;
  RETURN inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_overdue_dues_batch(p_today date)
RETURNS TABLE(marked integer, recipients jsonb) LANGUAGE sql SET search_path = '' AS $$
  WITH batch AS (
    SELECT id FROM public.payments
    WHERE status IN ('pending', 'partial') AND due_date < p_today
    ORDER BY id LIMIT 200 FOR UPDATE SKIP LOCKED
  ), changed AS (
    UPDATE public.payments AS p SET status = 'overdue'
    FROM batch AS b WHERE p.id = b.id
    RETURNING p.id, p.org_id, p.member_id, p.amount, p.paid_amount
  ), recipients AS (
    -- The payment status trigger already writes the in-app notice in this transaction.
    -- The route uses these rows only for optional push delivery.
    SELECT m.user_id
    FROM changed AS c JOIN public.member_profiles AS m ON m.id = c.member_id
    JOIN public.org_members AS membership ON membership.org_id = c.org_id AND membership.user_id = m.user_id
    WHERE membership.status NOT IN ('removed', 'pending_invite')
  )
  SELECT (SELECT count(*)::integer FROM changed),
    COALESCE(jsonb_agg(jsonb_build_object('userId', user_id)), '[]'::jsonb)
  FROM recipients;
$$;
REVOKE EXECUTE ON FUNCTION public.post_recurring_dues(uuid, timestamptz),
  public.mark_overdue_dues_batch(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_recurring_dues(uuid, timestamptz),
  public.mark_overdue_dues_batch(date) TO service_role;
