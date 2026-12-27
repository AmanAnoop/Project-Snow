-- 352: recruit closeout after rush. Safe to run twice. Deletes no rows. Contact
-- details are removed only where a chapter has chosen that.
ALTER TABLE public.pnm_leads ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE OR REPLACE FUNCTION public.set_recruit_retention(p_org_id uuid, p_remove_contacts boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT coalesce(public.has_permission(p_org_id, 'manage_recruitment'), false) THEN
    RAISE EXCEPTION 'You can''t change this for this chapter.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.organizations
  SET settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('recruit_closeout_removes_contacts', coalesce(p_remove_contacts, false))
  WHERE id = p_org_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.pnm_closeout(p_org_id uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_remove boolean;
  v_count int;
BEGIN
  IF NOT coalesce(public.has_permission(p_org_id, 'manage_recruitment'), false) THEN
    RAISE EXCEPTION 'You can''t close out rush for this chapter.' USING ERRCODE = '42501';
  END IF;
  -- One closeout at a time for a chapter.
  SELECT coalesce(o.settings -> 'recruit_closeout_removes_contacts' = 'true'::jsonb, false) INTO v_remove
  FROM public.organizations o WHERE o.id = p_org_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.pnm_bid_votes v WHERE v.org_id = p_org_id AND v.status = 'open') THEN
    RAISE EXCEPTION 'Close or cancel the open bid votes first.' USING ERRCODE = 'P0001';
  END IF;

  WITH archived AS (
    UPDATE public.pnm_leads l SET archived_at = now()
    WHERE l.org_id = p_org_id AND l.archived_at IS NULL
    RETURNING l.id
  )
  SELECT count(*)::int INTO v_count FROM archived;

  IF v_remove THEN
    -- Those who accepted are joining. A number that asked for no texts is kept,
    -- so the request is still honoured.
    UPDATE public.pnm_leads l SET
      email = NULL,
      instagram_handle = NULL,
      phone = CASE WHEN l.opted_out THEN l.phone END,
      communication_consent = false
    WHERE l.org_id = p_org_id AND l.archived_at IS NOT NULL AND l.stage IS DISTINCT FROM 'accepted';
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
  UPDATE public.pnm_leads SET archived_at = NULL WHERE id = p_pnm_id AND org_id = p_org_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_recruit_retention(uuid, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pnm_closeout(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pnm_restore(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_recruit_retention(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pnm_closeout(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pnm_restore(uuid, uuid) TO authenticated;
