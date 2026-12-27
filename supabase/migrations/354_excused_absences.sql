-- 354: members ask to be excused from an event, someone who runs events decides,
-- and an approved absence is left out of the attendance rate. Safe to run twice.

CREATE TABLE IF NOT EXISTS public.event_absences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_event_absences_org ON public.event_absences (org_id, created_at DESC);
ALTER TABLE public.event_absences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.event_absences FROM PUBLIC, anon, authenticated;
-- Read only; the two functions below do the writing.
GRANT SELECT ON public.event_absences TO authenticated;
GRANT ALL ON public.event_absences TO service_role;
DROP POLICY IF EXISTS event_absences_select ON public.event_absences;
CREATE POLICY event_absences_select ON public.event_absences FOR SELECT TO authenticated
  USING (
    public.has_permission(org_id, 'manage_events')
    OR EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = member_id AND m.user_id = (SELECT auth.uid()))
  );

-- On for this chapter: the platform switch and the chapter's own. Internal.
CREATE OR REPLACE FUNCTION public.absences_on(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_settings s WHERE s.key = 'feature_flags' AND s.value -> 'absences' = 'true'::jsonb)
    AND EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org_id AND o.settings #> '{platform_modules,absences}' = 'true'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.absences_on(uuid) FROM PUBLIC, anon, authenticated;

-- For yourself only. Asking again changes the reason until it is decided.
CREATE OR REPLACE FUNCTION public.request_absence(p_event_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_org uuid;
  v_member uuid;
BEGIN
  SELECT e.org_id INTO v_org FROM public.events e WHERE e.id = p_event_id;
  SELECT m.id INTO v_member FROM public.member_profiles m
    JOIN public.org_members om ON om.org_id = m.org_id AND om.user_id = m.user_id AND om.status = 'active'
  WHERE m.org_id = v_org AND m.user_id = (SELECT auth.uid());
  IF v_member IS NULL THEN
    RAISE EXCEPTION 'You can''t ask to be excused from this event.' USING ERRCODE = '42501';
  END IF;
  -- The switch of the event's chapter, whichever chapter the person is looking at.
  IF NOT public.absences_on(v_org) THEN
    RAISE EXCEPTION 'Excused absences aren''t switched on for this chapter.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Say why you can''t be there.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.event_absences (org_id, event_id, member_id, reason)
  VALUES (v_org, p_event_id, v_member, left(btrim(p_reason), 500))
  ON CONFLICT (event_id, member_id) DO UPDATE SET reason = excluded.reason
    WHERE public.event_absences.status = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This one is already decided.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_absence(p_absence_id uuid, p_approve boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.event_absences;
BEGIN
  SELECT * INTO v_row FROM public.event_absences WHERE id = p_absence_id FOR UPDATE;
  IF v_row.id IS NULL OR NOT coalesce(public.has_permission(v_row.org_id, 'manage_events'), false) THEN
    RAISE EXCEPTION 'You can''t decide this.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.absences_on(v_row.org_id)
    OR NOT EXISTS (SELECT 1 FROM public.events e WHERE e.id = v_row.event_id AND e.org_id = v_row.org_id) THEN
    RAISE EXCEPTION 'Excused absences aren''t switched on for this chapter.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = v_row.member_id AND m.user_id = (SELECT auth.uid())) THEN
    RAISE EXCEPTION 'Someone else has to decide your own.' USING ERRCODE = '42501';
  END IF;
  IF v_row.status <> 'pending' THEN
    RAISE EXCEPTION 'This one is already decided.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.event_absences
  SET status = CASE WHEN p_approve THEN 'approved' ELSE 'declined' END, decided_by = (SELECT auth.uid()), decided_at = now()
  WHERE id = p_absence_id;
END;
$$;
REVOKE ALL ON FUNCTION public.request_absence(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.decide_absence(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_absence(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.decide_absence(uuid, boolean) TO authenticated;

-- The rate from 065, with one change: an event someone was excused from, and
-- did not attend, is not counted for them either way.
CREATE OR REPLACE FUNCTION public.refresh_org_attendance_rates(p_org_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_org_id IS NULL THEN
    RETURN;
  END IF;
  WITH tracked AS (
    SELECT e.id
    FROM public.events e
    WHERE e.org_id = p_org_id
      AND e.starts_at <= now()
      AND e.starts_at > now() - interval '180 days'
      AND EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = e.id AND r.checked_in)
  ),
  counts AS (
    SELECT mp.id,
      count(t.id) FILTER (WHERE r.present) AS attended,
      count(t.id) FILTER (WHERE r.present OR a.id IS NULL) AS expected
    FROM public.member_profiles mp
    LEFT JOIN tracked t ON true
    LEFT JOIN LATERAL (
      SELECT true AS present FROM public.event_rsvps x
      WHERE x.event_id = t.id AND x.member_id = mp.id AND x.checked_in LIMIT 1
    ) r ON true
    LEFT JOIN public.event_absences a ON a.event_id = t.id AND a.member_id = mp.id AND a.status = 'approved'
    WHERE mp.org_id = p_org_id
    GROUP BY mp.id
  ),
  rates AS (
    SELECT id, CASE WHEN expected = 0 THEN 100 ELSE least(100, round(100.0 * attended / expected))::int END AS rate
    FROM counts
  )
  UPDATE public.member_profiles mp
  SET attendance_rate = rates.rate
  FROM rates
  WHERE mp.id = rates.id AND mp.attendance_rate IS DISTINCT FROM rates.rate;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_org_attendance_rates(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_org_attendance_rates(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.event_absences_refresh_rate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.refresh_org_attendance_rates(CASE WHEN TG_OP = 'DELETE' THEN OLD.org_id ELSE NEW.org_id END);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.event_absences_refresh_rate() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_event_absences_rate ON public.event_absences;
CREATE TRIGGER trg_event_absences_rate AFTER INSERT OR UPDATE OF status OR DELETE ON public.event_absences
  FOR EACH ROW EXECUTE FUNCTION public.event_absences_refresh_rate();
