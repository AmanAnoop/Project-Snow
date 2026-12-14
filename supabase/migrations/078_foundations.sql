-- 078: shared foundations — positions (for role-based assignment) and an
-- activity log (for timelines). Additive and re-runnable.

-- ── Positions ────────────────────────────────────────────────
-- A position is a seat on the chapter's officer board ("Treasurer", "Risk
-- Chair"). Work can be assigned to a position, so it follows whoever holds it.
CREATE TABLE IF NOT EXISTS public.org_positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  key text NOT NULL,
  title text NOT NULL,
  description text,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, key),
  CHECK (key ~ '^[a-z0-9_]{1,48}$')
);

CREATE TABLE IF NOT EXISTS public.org_position_holders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  position_id uuid NOT NULL REFERENCES public.org_positions(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  member_id uuid REFERENCES public.member_profiles(id) ON DELETE SET NULL,
  starts_on date,
  ends_on date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (user_id IS NOT NULL OR member_id IS NOT NULL),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);

CREATE INDEX IF NOT EXISTS idx_org_positions_org ON public.org_positions(org_id);
CREATE INDEX IF NOT EXISTS idx_org_position_holders_org ON public.org_position_holders(org_id);
CREATE INDEX IF NOT EXISTS idx_org_position_holders_position ON public.org_position_holders(position_id);
CREATE INDEX IF NOT EXISTS idx_org_position_holders_user ON public.org_position_holders(user_id);
CREATE INDEX IF NOT EXISTS idx_org_position_holders_member ON public.org_position_holders(member_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_org_position_holders_current
  ON public.org_position_holders(position_id, user_id) WHERE ends_on IS NULL AND user_id IS NOT NULL;

ALTER TABLE public.org_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.org_position_holders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_positions_select ON public.org_positions;
CREATE POLICY org_positions_select ON public.org_positions FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
DROP POLICY IF EXISTS org_positions_insert ON public.org_positions;
CREATE POLICY org_positions_insert ON public.org_positions FOR INSERT TO authenticated
  WITH CHECK (public.is_org_admin(org_id));
DROP POLICY IF EXISTS org_positions_update ON public.org_positions;
CREATE POLICY org_positions_update ON public.org_positions FOR UPDATE TO authenticated
  USING (public.is_org_admin(org_id)) WITH CHECK (public.is_org_admin(org_id));
DROP POLICY IF EXISTS org_positions_delete ON public.org_positions;
CREATE POLICY org_positions_delete ON public.org_positions FOR DELETE TO authenticated
  USING (public.is_org_admin(org_id));

DROP POLICY IF EXISTS org_position_holders_select ON public.org_position_holders;
CREATE POLICY org_position_holders_select ON public.org_position_holders FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
DROP POLICY IF EXISTS org_position_holders_insert ON public.org_position_holders;
CREATE POLICY org_position_holders_insert ON public.org_position_holders FOR INSERT TO authenticated
  WITH CHECK (public.is_org_admin(org_id));
DROP POLICY IF EXISTS org_position_holders_update ON public.org_position_holders;
CREATE POLICY org_position_holders_update ON public.org_position_holders FOR UPDATE TO authenticated
  USING (public.is_org_admin(org_id)) WITH CHECK (public.is_org_admin(org_id));
DROP POLICY IF EXISTS org_position_holders_delete ON public.org_position_holders;
CREATE POLICY org_position_holders_delete ON public.org_position_holders FOR DELETE TO authenticated
  USING (public.is_org_admin(org_id));

-- Backfill: one position per officer role in use, held by whoever has it now.
INSERT INTO public.org_positions (org_id, key, title, sort_order)
SELECT DISTINCT om.org_id, om.role::text,
  initcap(replace(om.role::text, '_', ' ')),
  CASE om.role::text WHEN 'owner' THEN 0 WHEN 'president' THEN 1 WHEN 'vice_president' THEN 2 WHEN 'treasurer' THEN 3 ELSE 10 END
FROM public.org_members om
WHERE om.status::text NOT IN ('removed', 'pending_invite')
  AND om.role::text NOT IN ('general_member', 'alumni', 'parent', 'player')
ON CONFLICT (org_id, key) DO NOTHING;

INSERT INTO public.org_position_holders (org_id, position_id, user_id, member_id, starts_on)
SELECT om.org_id, p.id, om.user_id,
  (SELECT mp.id FROM public.member_profiles mp WHERE mp.org_id = om.org_id AND mp.user_id = om.user_id LIMIT 1),
  coalesce(om.joined_at::date, current_date)
FROM public.org_members om
JOIN public.org_positions p ON p.org_id = om.org_id AND p.key = om.role::text
WHERE om.status::text NOT IN ('removed', 'pending_invite')
  AND om.user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.org_position_holders h
    WHERE h.position_id = p.id AND h.user_id = om.user_id AND h.ends_on IS NULL
  );

-- Users currently holding a position (by key) — for role-based assignment.
CREATE OR REPLACE FUNCTION public.org_position_user_ids(p_org_id uuid, p_key text)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT h.user_id
  FROM public.org_position_holders h
  JOIN public.org_positions p ON p.id = h.position_id
  WHERE p.org_id = p_org_id AND p.key = p_key
    AND h.user_id IS NOT NULL
    AND (h.ends_on IS NULL OR h.ends_on >= public.org_today(p_org_id))
    AND (h.starts_on IS NULL OR h.starts_on <= public.org_today(p_org_id));
$$;
REVOKE ALL ON FUNCTION public.org_position_user_ids(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_position_user_ids(uuid, text) TO authenticated, service_role;

-- ── Activity log ─────────────────────────────────────────────
-- What happened to a record, for its timeline. Never store private details
-- (hardship reasons, medical notes) here: the whole chapter can read it.
CREATE TABLE IF NOT EXISTS public.activity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  action text NOT NULL,
  summary text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (entity_type ~ '^[a-z_]{1,48}$'),
  CHECK (action ~ '^[a-z_]{1,48}$'),
  CHECK (char_length(summary) <= 500)
);

CREATE INDEX IF NOT EXISTS idx_activity_events_entity
  ON public.activity_events(org_id, entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_events_org_created ON public.activity_events(org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_events_actor ON public.activity_events(actor_id);

ALTER TABLE public.activity_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS activity_events_select ON public.activity_events;
CREATE POLICY activity_events_select ON public.activity_events FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
-- Members write their own entries; nobody edits or deletes history.
DROP POLICY IF EXISTS activity_events_insert ON public.activity_events;
CREATE POLICY activity_events_insert ON public.activity_events FOR INSERT TO authenticated
  WITH CHECK (actor_id = (SELECT auth.uid()) AND public.is_org_member(org_id));

COMMENT ON TABLE public.activity_events IS
  'Timeline of changes per record (lib/activity.ts). Readable by the whole org: keep private details out.';
COMMENT ON TABLE public.org_positions IS
  'Officer seats. Tasks and approvals can target a position so they follow whoever holds it.';
