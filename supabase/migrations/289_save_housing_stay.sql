-- 289: a room assignment is saved in one locked step.
--
-- The route works out how a move changes someone's rent and an officer agrees to
-- those exact amounts. This saves the stay only if the amounts are still the
-- same, and only if the member has no other room and the room has a free bed at
-- that moment. Two officers saving at once wait for each other.
--
-- Runs as the caller, so the rules on housing_rooms and housing_assignments
-- decide who may save. Safe to run twice.
--
-- p_stay: id (to change one), room_id, member_id, move_in, move_out, and any of
--   rent_amount, rent_period, rent_due_day, deposit_paid. When changing a stay,
--   only the fields sent are changed.
-- p_seen: what the rent was worked out from, or null when the rent isn't part
--   of this change. { rent_amount, rent_period, room_rent, moved_from: null or
--   { move_out, rent_amount, rent_period, room_rent } }
CREATE OR REPLACE FUNCTION public.save_housing_stay(p_org_id uuid, p_stay jsonb, p_seen jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_id uuid := (p_stay ->> 'id')::uuid;
  v public.housing_assignments;
  v_room public.housing_rooms;
  v_old record;
  v_same boolean;
BEGIN
  IF v_id IS NOT NULL THEN
    SELECT a.* INTO v FROM public.housing_assignments a JOIN public.housing_rooms r ON r.id = a.room_id
    WHERE a.id = v_id AND r.org_id = p_org_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'P0002'; END IF;
  ELSE
    v.room_id := (p_stay ->> 'room_id')::uuid;
    v.member_id := (p_stay ->> 'member_id')::uuid;
    v.rent_period := 'monthly';
    v.deposit_paid := false;
  END IF;

  -- One change for a member at a time, then the rooms involved, in a fixed
  -- order so two saves never wait for each other in a circle. Changing a room's
  -- price locks the same row.
  PERFORM pg_advisory_xact_lock(hashtextextended('housing_stay:' || v.member_id::text, 0));
  PERFORM 1 FROM public.housing_rooms r
  WHERE r.org_id = p_org_id AND (r.id = v.room_id OR r.id IN (SELECT a.room_id FROM public.housing_assignments a WHERE a.member_id = v.member_id))
  ORDER BY r.id FOR UPDATE;
  SELECT r.* INTO v_room FROM public.housing_rooms r WHERE r.id = v.room_id AND r.org_id = p_org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Room not found' USING ERRCODE = 'P0002'; END IF;
  IF v_id IS NOT NULL THEN
    SELECT a.* INTO v FROM public.housing_assignments a WHERE a.id = v_id FOR UPDATE;
  END IF;

  IF p_stay ? 'move_in' THEN v.move_in := (p_stay ->> 'move_in')::date; END IF;
  IF p_stay ? 'move_out' THEN v.move_out := (p_stay ->> 'move_out')::date; END IF;
  IF p_stay ? 'rent_amount' THEN v.rent_amount := (p_stay ->> 'rent_amount')::numeric; END IF;
  IF p_stay ? 'rent_period' THEN v.rent_period := p_stay ->> 'rent_period'; END IF;
  IF p_stay ? 'rent_due_day' THEN v.rent_due_day := (p_stay ->> 'rent_due_day')::int; END IF;
  IF p_stay ? 'deposit_paid' THEN v.deposit_paid := (p_stay ->> 'deposit_paid')::boolean; END IF;

  -- The same two rules the route explains first (open ends count as forever).
  IF EXISTS (
    SELECT 1 FROM public.housing_assignments a
    WHERE a.member_id = v.member_id AND a.id IS DISTINCT FROM v_id
      AND daterange(a.move_in, a.move_out, '[]') && daterange(v.move_in, v.move_out, '[]')
  ) THEN
    RAISE EXCEPTION 'This member already has a room for those dates. Set a move-out date on the other room first.' USING ERRCODE = 'PT409', DETAIL = 'conflict';
  END IF;
  IF (
    SELECT count(*) FROM public.housing_assignments a
    WHERE a.room_id = v.room_id AND a.id IS DISTINCT FROM v_id
      AND daterange(a.move_in, a.move_out, '[]') && daterange(v.move_in, v.move_out, '[]')
  ) >= coalesce(v_room.capacity, 1) THEN
    RAISE EXCEPTION 'Room % is full for those dates (capacity %).', v_room.room_number, coalesce(v_room.capacity, 1) USING ERRCODE = 'PT409', DETAIL = 'conflict';
  END IF;

  IF jsonb_typeof(p_seen) = 'object' THEN
    -- The stay this one moves them out of: the latest that ended in the 31 days
    -- before (MOVE_WINDOW_DAYS in lib/housing-charges.ts).
    SELECT a.move_out, a.rent_amount, coalesce(a.rent_period, 'monthly') AS rent_period, r.monthly_rent AS room_rent INTO v_old
    FROM public.housing_assignments a JOIN public.housing_rooms r ON r.id = a.room_id
    WHERE a.member_id = v.member_id AND a.id IS DISTINCT FROM v_id
      AND a.move_out < v.move_in AND a.move_out >= v.move_in - 31
    ORDER BY a.move_out DESC, a.id LIMIT 1;
    v_same := FOUND = coalesce(jsonb_typeof(p_seen -> 'moved_from') = 'object', false);
    IF v_same AND FOUND THEN
      v_same := v_old.move_out = (p_seen #>> '{moved_from,move_out}')::date
        AND v_old.rent_amount IS NOT DISTINCT FROM (p_seen #>> '{moved_from,rent_amount}')::numeric
        AND v_old.rent_period = p_seen #>> '{moved_from,rent_period}'
        AND v_old.room_rent IS NOT DISTINCT FROM (p_seen #>> '{moved_from,room_rent}')::numeric;
    END IF;
    IF v_same IS NOT TRUE
       OR v_room.monthly_rent IS DISTINCT FROM (p_seen ->> 'room_rent')::numeric
       OR v.rent_amount IS DISTINCT FROM (p_seen ->> 'rent_amount')::numeric
       OR coalesce(v.rent_period, 'monthly') IS DISTINCT FROM p_seen ->> 'rent_period' THEN
      RAISE EXCEPTION 'The rent changed while this was being saved. Check it again.' USING ERRCODE = 'PT409', DETAIL = 'rent_changed';
    END IF;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.housing_assignments (room_id, member_id, move_in, move_out, rent_amount, rent_period, deposit_paid)
    VALUES (v.room_id, v.member_id, v.move_in, v.move_out, v.rent_amount, v.rent_period, v.deposit_paid)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.housing_assignments
       SET move_in = v.move_in, move_out = v.move_out, rent_amount = v.rent_amount, rent_period = v.rent_period,
           rent_due_day = v.rent_due_day, deposit_paid = v.deposit_paid
     WHERE id = v_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'You don''t have permission to change this room.' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_housing_stay(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_housing_stay(uuid, jsonb, jsonb) TO authenticated, service_role;
