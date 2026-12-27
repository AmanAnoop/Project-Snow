-- 332: issuing team equipment is one step.
--
-- issue_team_equipment() locks the item, then checks it is this team's, that
-- the person is on this team, that they don't already hold it and that one is
-- left, and only then records it and lowers the count. Two people issuing the
-- last one get one success. Runs as the caller, so the rules on both tables
-- still decide who may issue. Safe to run twice.
CREATE OR REPLACE FUNCTION public.issue_team_equipment(
  p_org_id uuid, p_equipment_id uuid, p_member_id uuid, p_jersey_number text DEFAULT NULL, p_uniform_size text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_left int;
  v_id uuid;
BEGIN
  IF NOT public.has_permission(p_org_id, 'manage_equipment') THEN
    RAISE EXCEPTION 'You don''t have permission to do this.' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(e.quantity_available, 0) INTO v_left FROM public.sports_equipment e
  WHERE e.id = p_equipment_id AND e.org_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'no_item'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = p_member_id AND m.org_id = p_org_id) THEN
    RETURN jsonb_build_object('outcome', 'not_on_team');
  END IF;
  IF EXISTS (SELECT 1 FROM public.sports_equipment_assignments a
      WHERE a.equipment_id = p_equipment_id AND a.member_id = p_member_id AND a.returned_at IS NULL) THEN
    RETURN jsonb_build_object('outcome', 'already_has');
  END IF;
  IF v_left < 1 THEN RETURN jsonb_build_object('outcome', 'none_left'); END IF;

  INSERT INTO public.sports_equipment_assignments (equipment_id, member_id, jersey_number, uniform_size, condition)
  VALUES (p_equipment_id, p_member_id, p_jersey_number, p_uniform_size, 'good') RETURNING id INTO v_id;
  UPDATE public.sports_equipment SET quantity_available = v_left - 1 WHERE id = p_equipment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'You don''t have permission to do this.' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('outcome', 'issued', 'assignment_id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.issue_team_equipment(uuid, uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_team_equipment(uuid, uuid, uuid, text, text) TO authenticated;

-- A direct write cannot pair one team's item with another team's person.
CREATE OR REPLACE FUNCTION public.equipment_same_team()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sports_equipment e JOIN public.member_profiles m ON m.org_id = e.org_id
      WHERE e.id = NEW.equipment_id AND m.id = NEW.member_id) THEN
    RAISE EXCEPTION 'That person is not on this team' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.equipment_same_team() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_equipment_same_team ON public.sports_equipment_assignments;
CREATE TRIGGER trg_equipment_same_team BEFORE INSERT OR UPDATE OF equipment_id, member_id ON public.sports_equipment_assignments
  FOR EACH ROW EXECUTE FUNCTION public.equipment_same_team();
