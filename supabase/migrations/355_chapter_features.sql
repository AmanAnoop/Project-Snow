-- 355: a feature turned on or off for one chapter is saved together with who did it and when (#253).
-- Add-only, safe to run twice. Called only by PATCH /api/platform-admin/org-modules, after its staff check.
CREATE OR REPLACE FUNCTION public.platform_set_org_modules(p_org_id uuid, p_changes jsonb, p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_settings jsonb;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF p_actor IS NULL OR p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' OR p_changes = '{}'
    OR EXISTS (SELECT 1 FROM jsonb_each(p_changes) c WHERE jsonb_typeof(c.value) <> 'boolean') THEN
    RAISE EXCEPTION 'Each feature is either on or off.' USING ERRCODE = '22023';
  END IF;
  -- Held until this is saved, so two changes at once are both kept.
  SELECT coalesce(o.settings, '{}') INTO v_settings FROM public.organizations o WHERE o.id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_before := CASE WHEN jsonb_typeof(v_settings -> 'platform_modules') = 'object' THEN v_settings -> 'platform_modules' ELSE '{}' END;
  v_after := v_before || p_changes;
  IF v_after = v_before THEN RETURN v_after; END IF;
  UPDATE public.organizations SET settings = v_settings || jsonb_build_object('platform_modules', v_after) WHERE id = p_org_id;
  INSERT INTO public.audit_logs (org_id, actor_id, action, resource_type, resource_id, metadata)
  VALUES (p_org_id, p_actor, 'platform_org_modules_updated', 'organizations', p_org_id::text, jsonb_build_object('changes', p_changes));
  RETURN v_after;
END;
$$;
REVOKE ALL ON FUNCTION public.platform_set_org_modules(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.platform_set_org_modules(uuid, jsonb, uuid) TO service_role;
