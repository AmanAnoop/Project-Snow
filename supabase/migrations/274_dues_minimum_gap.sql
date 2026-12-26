-- 274: monthly dues never bill twice for the same month.
--
-- The function from migration 227 with one line changed: a monthly charge needs
-- at least 15 days since the last bill. Bills made by this function are always
-- 28 days or more apart, so the gap only matters for dates an earlier job left.
--
-- What the first run does with an item that has not been billed for months: it
-- posts one charge, for the latest scheduled day, and never the months it
-- missed. That was already the rule; it is now tested. Safe to run twice.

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
    -- A bill counts for the scheduled day it is closest to. The earlier job
    -- billed every 30 days, so its last bill can sit a few days before this
    -- day: that bill was already for this month.
    IF next_cycle - last_billed < 15 THEN RETURN 0; END IF;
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
REVOKE EXECUTE ON FUNCTION public.post_recurring_dues(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_recurring_dues(uuid, timestamptz) TO service_role;
