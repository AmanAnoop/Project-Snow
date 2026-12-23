-- Default positions can be edited after creation. Replays never overwrite edits.
DO $$
BEGIN
  IF to_regprocedure('public.seed_position_templates(uuid)') IS NULL THEN
    -- Only backfill an existing House Manager once. Existing custom positions
    -- with different keys keep their explicitly chosen permissions.
    INSERT INTO public.position_permissions (position_id, permission)
    SELECT id, 'manage_housing' FROM public.org_positions WHERE key = 'house_manager'
    ON CONFLICT DO NOTHING;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.seed_position_templates(p_org_id uuid)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  WITH templates(key, title, sort_order, permissions) AS (
    VALUES
      ('internal_vice_president', 'Internal Vice President', 2, ARRAY[
        'manage_org_settings','view_roster','edit_roster','manage_tasks','manage_governance',
        'view_documents','manage_documents','manage_housing','manage_nme','view_standards']),
      ('external_vice_president', 'External Vice President', 2, ARRAY[
        'manage_org_settings','manage_events','manage_guest_lists','manage_philanthropy',
        'manage_alumni','manage_social','send_announcements','manage_interchapter']),
      ('house_manager', 'House Manager', 20, ARRAY['manage_housing'])
  ), created AS (
    INSERT INTO public.org_positions (org_id, key, title, sort_order)
    SELECT p_org_id, key, title, sort_order FROM templates
    ON CONFLICT (org_id, key) DO NOTHING
    RETURNING id, key
  )
  INSERT INTO public.position_permissions (position_id, permission)
  SELECT c.id, unnest(t.permissions) FROM created c JOIN templates t ON t.key = c.key;
$$;

CREATE OR REPLACE FUNCTION public.seed_chapter_positions_on_create()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.type::text IN ('fraternity', 'sorority') THEN
    PERFORM public.seed_position_templates(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.seed_position_templates(uuid), public.seed_chapter_positions_on_create()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_seed_chapter_positions ON public.organizations;
CREATE TRIGGER trg_seed_chapter_positions AFTER INSERT ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.seed_chapter_positions_on_create();

SELECT public.seed_position_templates(id) FROM public.organizations
WHERE type::text IN ('fraternity', 'sorority');
