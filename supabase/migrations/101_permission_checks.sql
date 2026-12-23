-- Mark historical role terms before making manual the default for new terms.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'org_position_holders' AND column_name = 'source'
  ) THEN
    ALTER TABLE public.org_position_holders ADD COLUMN source text NOT NULL DEFAULT 'manual'
      CHECK (source IN ('role', 'manual'));
    UPDATE public.org_position_holders h SET source = 'role'
    FROM public.org_positions p WHERE p.id = h.position_id AND public.is_role_position_key(p.key);
  END IF;
END;
$$;

-- A delayed cleanup job cannot extend a temporary platform support membership.
-- Ordinary memberships have no "created_membership" session and keep their access.
CREATE INDEX IF NOT EXISTS idx_impersonation_created_membership
  ON public.platform_impersonation_sessions(membership_id) WHERE created_membership;

CREATE OR REPLACE FUNCTION public.membership_has_live_support_access(p_membership_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.platform_impersonation_sessions s
    WHERE s.membership_id = p_membership_id AND s.created_membership
  ) OR EXISTS (
    SELECT 1 FROM public.platform_impersonation_sessions s
    WHERE s.membership_id = p_membership_id AND s.created_membership
      AND s.ended_at IS NULL AND s.expires_at > now()
  );
$$;
REVOKE ALL ON FUNCTION public.membership_has_live_support_access(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.effective_permissions(p_org_id uuid)
RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH membership AS (
    SELECT om.role, om.status::text AS status
    FROM public.org_members om
    WHERE om.org_id = p_org_id AND om.user_id = (SELECT auth.uid())
      AND om.status::text NOT IN ('removed', 'pending_invite', 'suspended')
      AND public.membership_has_live_support_access(om.id)
  ), chapter AS (
    SELECT public.org_today(p_org_id) AS today
  )
  SELECT r.permission FROM membership m JOIN public.role_permissions r ON r.role = m.role
  UNION
  SELECT pp.permission
  FROM membership m
  JOIN public.org_position_holders h ON h.org_id = p_org_id
    AND h.user_id = (SELECT auth.uid())
  JOIN public.org_positions p ON p.id = h.position_id AND p.org_id = h.org_id
  JOIN public.position_permissions pp ON pp.position_id = p.id
  JOIN public.permissions perm ON perm.key = pp.permission AND perm.delegable
  CROSS JOIN chapter
  WHERE public.is_seat_eligible_status(m.status)
    AND (h.starts_on IS NULL OR h.starts_on <= chapter.today)
    AND (h.ends_on IS NULL OR h.ends_on > chapter.today);
$$;

CREATE OR REPLACE FUNCTION public.has_permission(p_org_id uuid, p_permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.effective_permissions(p_org_id) AS permission
    WHERE permission = p_permission);
$$;
REVOKE ALL ON FUNCTION public.effective_permissions(uuid), public.has_permission(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.effective_permissions(uuid), public.has_permission(uuid, text) TO authenticated;
-- Anonymous policy evaluation must be able to return false without throwing.
GRANT EXECUTE ON FUNCTION public.has_permission(uuid, text) TO anon;

CREATE OR REPLACE FUNCTION public.trg_org_members_sync_positions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date;
  v_old_key text;
  v_new_key text;
  v_position uuid;
BEGIN
  IF NEW.user_id IS NULL THEN RETURN NEW; END IF;
  v_today := public.org_today(NEW.org_id);

  IF TG_OP = 'UPDATE'
     AND public.is_seat_eligible_status(OLD.status::text)
     AND public.is_officer_role(OLD.role::text) THEN
    v_old_key := OLD.role::text;
  END IF;
  IF public.is_seat_eligible_status(NEW.status::text)
     AND public.is_officer_role(NEW.role::text)
     AND NEW.role::text ~ '^[a-z0-9_]{1,48}$' THEN
    v_new_key := NEW.role::text;
  END IF;

  -- Left the chapter (or can't hold a seat): end automatic terms.
  IF NOT public.is_seat_eligible_status(NEW.status::text) THEN
    UPDATE public.org_position_holders h
       SET ends_on = greatest(v_today, coalesce(h.starts_on, v_today))
     WHERE h.org_id = NEW.org_id AND h.user_id = NEW.user_id AND h.source = 'role'
       AND (h.ends_on IS NULL OR h.ends_on > v_today);
  -- Role changed: leave the old role's seat.
  ELSIF v_old_key IS NOT NULL AND v_old_key IS DISTINCT FROM v_new_key THEN
    UPDATE public.org_position_holders h
       SET ends_on = greatest(v_today, coalesce(h.starts_on, v_today))
      FROM public.org_positions p
     WHERE p.id = h.position_id
       AND p.org_id = NEW.org_id AND p.key = v_old_key
       AND h.user_id = NEW.user_id AND h.org_id = NEW.org_id AND h.source = 'role'
       AND (h.ends_on IS NULL OR h.ends_on > v_today);
  END IF;

  -- Take the new role's seat.
  IF v_new_key IS NOT NULL
     AND (TG_OP = 'INSERT' OR v_old_key IS DISTINCT FROM v_new_key) THEN
    INSERT INTO public.org_positions (org_id, key, title, sort_order)
    VALUES (NEW.org_id, v_new_key, public.position_title_for_role(v_new_key), public.position_sort_for_role(v_new_key))
    ON CONFLICT (org_id, key) DO NOTHING;

    SELECT p.id INTO v_position FROM public.org_positions p
    WHERE p.org_id = NEW.org_id AND p.key = v_new_key;

    IF v_position IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.org_position_holders h
      WHERE h.position_id = v_position AND h.user_id = NEW.user_id
        AND (h.ends_on IS NULL OR h.ends_on > v_today)
    ) THEN
      -- A seat ended earlier today and taken again: reopen it instead of
      -- adding a second row.
      UPDATE public.org_position_holders h
         SET ends_on = NULL
       WHERE h.position_id = v_position AND h.user_id = NEW.user_id
         AND h.id = (
           SELECT prior.id FROM public.org_position_holders prior
           WHERE prior.position_id = v_position AND prior.user_id = NEW.user_id
             AND prior.ends_on = v_today AND prior.source = 'role'
             AND coalesce(prior.starts_on, v_today) <= v_today
           ORDER BY prior.created_at DESC, prior.id DESC LIMIT 1
         )
         AND coalesce(h.starts_on, v_today) <= v_today
         AND NOT EXISTS (
           SELECT 1 FROM public.org_position_holders h3
           WHERE h3.position_id = v_position AND h3.user_id = NEW.user_id AND h3.ends_on IS NULL
         );
      IF NOT FOUND THEN
        INSERT INTO public.org_position_holders (org_id, position_id, user_id, member_id, starts_on, source)
        VALUES (
          NEW.org_id, v_position, NEW.user_id,
          (SELECT mp.id FROM public.member_profiles mp WHERE mp.org_id = NEW.org_id AND mp.user_id = NEW.user_id LIMIT 1),
          v_today, 'role'
        );
      END IF;
      -- Either write fires the holder trigger, which moves open tasks.
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_org_members_sync_positions() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.org_position_user_ids(p_org_id uuid, p_key text)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT h.user_id
  FROM public.org_position_holders h
  JOIN public.org_positions p ON p.id = h.position_id AND p.org_id = h.org_id
  JOIN public.org_members om ON om.org_id = h.org_id AND om.user_id = h.user_id
  WHERE p.org_id = p_org_id AND p.key = p_key
    AND public.is_seat_eligible_status(om.status::text)
    AND (h.ends_on IS NULL OR h.ends_on > public.org_today(p_org_id))
    AND (h.starts_on IS NULL OR h.starts_on <= public.org_today(p_org_id))
  ORDER BY h.starts_on DESC NULLS LAST, h.created_at DESC;
$$;
