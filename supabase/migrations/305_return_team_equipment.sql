-- 305: returning team equipment is one step.
--
-- return_team_equipment() marks items returned and puts them back in stock
-- together, or does neither. The items are locked first, so the same return
-- sent twice, or by two people at once, counts once. It only touches items of
-- the chapter it is given.
--
-- Runs as the caller, so the rules on both tables (manage_equipment) decide who
-- may return. Safe to run twice.
CREATE OR REPLACE FUNCTION public.return_team_equipment(p_org_id uuid, p_assignment_ids uuid[], p_condition text DEFAULT 'good')
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_found int;
  v_returned int := 0;
  r record;
BEGIN
  IF NOT public.has_permission(p_org_id, 'manage_equipment') THEN
    RAISE EXCEPTION 'You don''t have permission to do this.' USING ERRCODE = '42501';
  END IF;
  -- In id order, so two returns of several items never wait for each other in a circle.
  PERFORM 1 FROM public.sports_equipment e
  WHERE e.org_id = p_org_id AND e.id IN (SELECT a.equipment_id FROM public.sports_equipment_assignments a WHERE a.id = ANY (p_assignment_ids))
  ORDER BY e.id FOR UPDATE;

  SELECT count(*) INTO v_found
  FROM public.sports_equipment_assignments a JOIN public.sports_equipment e ON e.id = a.equipment_id
  WHERE a.id = ANY (p_assignment_ids) AND e.org_id = p_org_id;

  FOR r IN
    WITH back AS (
      UPDATE public.sports_equipment_assignments a
         SET returned_at = now(), condition = coalesce(p_condition, 'good')
        FROM public.sports_equipment e
       WHERE a.id = ANY (p_assignment_ids) AND e.id = a.equipment_id AND e.org_id = p_org_id AND a.returned_at IS NULL
      RETURNING a.equipment_id
    ) SELECT equipment_id, count(*)::int AS items FROM back GROUP BY equipment_id ORDER BY equipment_id
  LOOP
    UPDATE public.sports_equipment SET quantity_available = coalesce(quantity_available, 0) + r.items WHERE id = r.equipment_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'You don''t have permission to do this.' USING ERRCODE = '42501'; END IF;
    v_returned := v_returned + r.items;
  END LOOP;
  RETURN jsonb_build_object('found', v_found, 'returned', v_returned);
END;
$$;
REVOKE ALL ON FUNCTION public.return_team_equipment(uuid, uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_team_equipment(uuid, uuid[], text) TO authenticated;
