-- 352: recruit closeout after rush. Safe to run twice. Deletes no rows. Contact
-- details are removed only where a chapter has chosen that.
ALTER TABLE public.pnm_leads ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- On for this chapter: the platform switch and the chapter's own. Internal.
CREATE OR REPLACE FUNCTION public.pnm_closeout_on(p_org_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_settings s WHERE s.key = 'feature_flags' AND s.value -> 'recruitment_closeout' = 'true'::jsonb)
    AND EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = p_org_id AND o.settings #> '{platform_modules,recruitment_closeout}' = 'true'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.pnm_closeout_on(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_recruit_retention(p_org_id uuid, p_remove_contacts boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.has_permission(p_org_id, 'manage_recruitment'), false) THEN
    RAISE EXCEPTION 'You can''t change this for this chapter.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.pnm_closeout_on(p_org_id) THEN
    RAISE EXCEPTION 'Closeout isn''t switched on for this chapter.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.organizations
  SET settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('recruit_closeout_removes_contacts', coalesce(p_remove_contacts, false))
  WHERE id = p_org_id;
END;
$$;

-- The officer confirms an exact list of recruits and what happens to their
-- contacts. If either is no longer true, nothing happens and they look again.
CREATE OR REPLACE FUNCTION public.pnm_closeout(p_org_id uuid, p_pnm_ids uuid[], p_remove_contacts boolean)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_remove boolean;
  v_count int;
BEGIN
  IF NOT coalesce(public.has_permission(p_org_id, 'manage_recruitment'), false) THEN
    RAISE EXCEPTION 'You can''t close out rush for this chapter.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.pnm_closeout_on(p_org_id) THEN
    RAISE EXCEPTION 'Closeout isn''t switched on for this chapter.' USING ERRCODE = '42501';
  END IF;
  -- One closeout at a time for a chapter: a second officer waits here, then finds the list changed.
  SELECT coalesce(o.settings -> 'recruit_closeout_removes_contacts' = 'true'::jsonb, false) INTO v_remove
  FROM public.organizations o WHERE o.id = p_org_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.pnm_bid_votes v WHERE v.org_id = p_org_id AND v.status = 'open') THEN
    RAISE EXCEPTION 'Close or cancel the open bid votes first.' USING ERRCODE = 'P0001';
  END IF;
  IF v_remove IS DISTINCT FROM p_remove_contacts
    OR coalesce(cardinality(p_pnm_ids), 0) = 0
    OR (SELECT array_agg(l.id ORDER BY l.id) FROM public.pnm_leads l WHERE l.org_id = p_org_id AND l.archived_at IS NULL)
      IS DISTINCT FROM (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_pnm_ids) x) THEN
    RAISE EXCEPTION 'The list or the contact choice has changed. Check it again.' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.pnm_leads SET archived_at = now() WHERE org_id = p_org_id AND id = ANY (p_pnm_ids);
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_remove THEN
    -- This batch only. Those who accepted are joining. A number that asked for
    -- no texts is kept, so the request is still honoured.
    UPDATE public.pnm_leads l SET
      email = NULL,
      instagram_handle = NULL,
      phone = CASE WHEN l.opted_out THEN l.phone END,
      communication_consent = false
    WHERE l.org_id = p_org_id AND l.id = ANY (p_pnm_ids) AND l.stage IS DISTINCT FROM 'accepted';
  END IF;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.pnm_restore(p_org_id uuid, p_pnm_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.has_permission(p_org_id, 'manage_recruitment'), false) THEN
    RAISE EXCEPTION 'You can''t restore recruits for this chapter.' USING ERRCODE = '42501';
  END IF;
  IF NOT public.pnm_closeout_on(p_org_id) THEN
    RAISE EXCEPTION 'Closeout isn''t switched on for this chapter.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.pnm_leads SET archived_at = NULL WHERE id = p_pnm_id AND org_id = p_org_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_recruit_retention(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pnm_closeout(uuid, uuid[], boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pnm_restore(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recruit_retention(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pnm_closeout(uuid, uuid[], boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pnm_restore(uuid, uuid) TO authenticated;
