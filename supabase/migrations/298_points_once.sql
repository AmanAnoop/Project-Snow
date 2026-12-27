-- One automatic points award per member and source: an event check-in or an
-- approved point request. Two scans or two approvals at once give one award.
-- Entries already there have no source and are left as they are, so this runs
-- on data that has repeats. Safe to run again.

ALTER TABLE public.member_point_entries ADD COLUMN IF NOT EXISTS source_key text;

COMMENT ON COLUMN public.member_point_entries.source_key IS
  'What an automatic award came from, such as checkin:<event id>. Empty for manual entries.';

CREATE UNIQUE INDEX IF NOT EXISTS member_point_entries_once
  ON public.member_point_entries (org_id, member_id, source_key)
  WHERE source_key IS NOT NULL;

-- A point request is decided once. The award and the decision are saved
-- together, under a lock on the request, so an approval and a denial at the
-- same moment give one outcome.
CREATE OR REPLACE FUNCTION public.decide_point_request(p_org_id uuid, p_request_id uuid, p_approve boolean, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_request public.point_requests;
  v_entry public.member_point_entries;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission(p_org_id, 'manage_points') THEN
    RAISE EXCEPTION 'You can''t review point requests here' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_request FROM public.point_requests WHERE id = p_request_id AND org_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002'; END IF;
  IF v_request.status <> 'pending' THEN RETURN jsonb_build_object('outcome', 'already_reviewed'); END IF;

  IF p_approve THEN
    IF NOT EXISTS (SELECT 1 FROM public.member_profiles WHERE id = v_request.member_id AND org_id = p_org_id) THEN
      RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002';
    END IF;
    -- An earlier approval may have added the points and stopped there.
    SELECT * INTO v_entry FROM public.member_point_entries
      WHERE org_id = p_org_id AND member_id = v_request.member_id AND request_id = p_request_id LIMIT 1;
    IF NOT FOUND THEN
      INSERT INTO public.member_point_entries
        (org_id, member_id, points, reason, category, entry_type, created_by, opportunity_id, request_id, source_key)
      VALUES (p_org_id, v_request.member_id, v_request.points_requested, v_request.reason, v_request.category, 'earned',
        auth.uid(), v_request.opportunity_id, p_request_id, 'request:' || p_request_id)
      RETURNING * INTO v_entry;
    END IF;
  ELSIF coalesce(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'A denial needs a reason' USING ERRCODE = '22023';
  END IF;

  UPDATE public.point_requests SET
    status = CASE WHEN p_approve THEN 'approved' ELSE 'denied' END,
    denial_reason = CASE WHEN p_approve THEN NULL ELSE btrim(p_reason) END,
    reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now(),
    point_entry_id = v_entry.id
  WHERE id = p_request_id
  RETURNING * INTO v_request;

  RETURN jsonb_build_object('outcome', v_request.status, 'request', to_jsonb(v_request),
    'entry', CASE WHEN p_approve THEN to_jsonb(v_entry) END);
END;
$$;
REVOKE ALL ON FUNCTION public.decide_point_request(uuid, uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_point_request(uuid, uuid, boolean, text) TO authenticated;

-- A decision stays made, however the row is written.
CREATE OR REPLACE FUNCTION public.keep_point_decision()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'This request was already reviewed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.keep_point_decision() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS point_requests_keep_decision ON public.point_requests;
CREATE TRIGGER point_requests_keep_decision BEFORE UPDATE OF status ON public.point_requests
  FOR EACH ROW EXECUTE FUNCTION public.keep_point_decision();
