-- 085: tasks & officer positions.
--
--   1. Positions follow roles. Changing a member's role (or removing them)
--      ends their seat and seats whoever now has the role, so work assigned
--      by position (event tasks, `org_position_user_ids`) reaches the right
--      person. Backfill makes today's holders match today's roles.
--   2. Open tasks assigned to a position move to the position's new holder,
--      with an entry on the task's timeline.
--   3. `org_position_user_ids` treats `ends_on` as the first day someone no
--      longer holds the seat (078 counted it as their last day, so a seat
--      ended today still pointed at the old holder until tomorrow).
--
-- Additive and re-runnable: no new tables, no dropped objects; functions are
-- CREATE OR REPLACE, triggers are dropped and recreated.

-- ── Helpers ──────────────────────────────────────────────────

-- Roles that are a seat on the board. Everyone else holds no position.
CREATE OR REPLACE FUNCTION public.is_officer_role(p_role text)
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_role IS NOT NULL
    AND p_role NOT IN ('general_member', 'alumni', 'parent', 'player');
$$;

-- Position keys that follow a role (as opposed to seats an admin created).
CREATE OR REPLACE FUNCTION public.is_role_position_key(p_key text)
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_key IN (
    'owner', 'president', 'vice_president', 'treasurer', 'secretary',
    'social_chair', 'recruitment_chair', 'risk_manager', 'philanthropy_chair',
    'alumni_chair', 'nme_chair', 'standards_chair', 'pr_chair', 'advisor',
    'university_admin', 'captain', 'co_captain', 'coach', 'travel_coordinator',
    'equipment_manager', 'safety_officer', 'tryout_coordinator', 'campus_rec_admin'
  );
$$;

-- Statuses in which a member can hold a seat.
CREATE OR REPLACE FUNCTION public.is_seat_eligible_status(p_status text)
RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_status IS NOT NULL
    AND p_status NOT IN ('removed', 'pending_invite', 'inactive', 'suspended', 'alumni');
$$;

-- Display title for a role-backed position (mirrors ROLE_LABELS in lib/permissions.ts).
CREATE OR REPLACE FUNCTION public.position_title_for_role(p_role text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_role
    WHEN 'owner' THEN 'Owner'
    WHEN 'president' THEN 'President'
    WHEN 'vice_president' THEN 'Vice President'
    WHEN 'treasurer' THEN 'Treasurer'
    WHEN 'secretary' THEN 'Secretary'
    WHEN 'social_chair' THEN 'Social Chair'
    WHEN 'recruitment_chair' THEN 'Recruitment Chair'
    WHEN 'risk_manager' THEN 'Risk Manager'
    WHEN 'philanthropy_chair' THEN 'Philanthropy Chair'
    WHEN 'alumni_chair' THEN 'Alumni Chair'
    WHEN 'nme_chair' THEN 'New Member Educator'
    WHEN 'standards_chair' THEN 'Standards Chair'
    WHEN 'pr_chair' THEN 'PR Chair'
    WHEN 'advisor' THEN 'Advisor'
    WHEN 'university_admin' THEN 'University Admin'
    WHEN 'captain' THEN 'Captain'
    WHEN 'co_captain' THEN 'Co-Captain'
    WHEN 'coach' THEN 'Coach'
    WHEN 'travel_coordinator' THEN 'Travel Coordinator'
    WHEN 'equipment_manager' THEN 'Equipment Manager'
    WHEN 'safety_officer' THEN 'Safety Officer'
    WHEN 'tryout_coordinator' THEN 'Tryout Coordinator'
    WHEN 'campus_rec_admin' THEN 'Campus Recreation Admin'
    ELSE initcap(replace(coalesce(p_role, ''), '_', ' '))
  END;
$$;

CREATE OR REPLACE FUNCTION public.position_sort_for_role(p_role text)
RETURNS int
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_role
    WHEN 'owner' THEN 0 WHEN 'president' THEN 1 WHEN 'vice_president' THEN 2
    WHEN 'treasurer' THEN 3 ELSE 10 END;
$$;

REVOKE ALL ON FUNCTION public.is_officer_role(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_role_position_key(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_role_position_key(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.is_seat_eligible_status(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.position_title_for_role(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.position_sort_for_role(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_officer_role(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_seat_eligible_status(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.position_title_for_role(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.position_sort_for_role(text) TO authenticated, service_role;

-- Who holds a seat today: started (or no start) and not yet ended.
-- `ends_on` is the first day the person no longer holds it.
CREATE OR REPLACE FUNCTION public.org_position_user_ids(p_org_id uuid, p_key text)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT h.user_id
  FROM public.org_position_holders h
  JOIN public.org_positions p ON p.id = h.position_id
  WHERE p.org_id = p_org_id AND p.key = p_key
    AND h.user_id IS NOT NULL
    AND (h.ends_on IS NULL OR h.ends_on > public.org_today(p_org_id))
    AND (h.starts_on IS NULL OR h.starts_on <= public.org_today(p_org_id))
  ORDER BY h.starts_on DESC NULLS LAST, h.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.org_position_user_ids(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_position_user_ids(uuid, text) TO authenticated, service_role;

-- ── Open tasks follow the seat ───────────────────────────────
-- Moves every open task assigned to a position to its current holder when
-- the task's assignee no longer holds the seat. A vacant seat leaves tasks
-- where they are (they move once someone takes it). Returns tasks moved.
CREATE OR REPLACE FUNCTION public.sync_position_tasks(p_position_id uuid, p_actor uuid DEFAULT NULL)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_pos record;
  v_today date;
  v_holder uuid;
  v_member uuid;
  v_name text;
  v_task record;
  v_moved int := 0;
BEGIN
  SELECT p.id, p.org_id, p.key, p.title INTO v_pos
  FROM public.org_positions p WHERE p.id = p_position_id;
  IF NOT FOUND THEN RETURN 0; END IF;

  v_today := public.org_today(v_pos.org_id);

  -- Newest current holder with an account who is still a member.
  SELECT h.user_id INTO v_holder
  FROM public.org_position_holders h
  JOIN public.org_members om ON om.org_id = v_pos.org_id AND om.user_id = h.user_id
  WHERE h.position_id = v_pos.id
    AND h.user_id IS NOT NULL
    AND (h.ends_on IS NULL OR h.ends_on > v_today)
    AND (h.starts_on IS NULL OR h.starts_on <= v_today)
    AND om.status::text NOT IN ('removed', 'pending_invite')
  ORDER BY h.starts_on DESC NULLS LAST, h.created_at DESC
  LIMIT 1;

  IF v_holder IS NULL THEN RETURN 0; END IF;

  SELECT mp.id, coalesce(nullif(mp.full_name, ''), 'New holder') INTO v_member, v_name
  FROM public.member_profiles mp
  WHERE mp.org_id = v_pos.org_id AND mp.user_id = v_holder
  LIMIT 1;
  IF v_name IS NULL THEN
    SELECT coalesce(nullif(pr.preferred_name, ''), nullif(pr.full_name, ''), 'New holder') INTO v_name
    FROM public.profiles pr WHERE pr.id = v_holder;
  END IF;
  v_name := coalesce(v_name, 'New holder');

  FOR v_task IN
    SELECT t.id, t.assigned_to
    FROM public.tasks t
    WHERE t.org_id = v_pos.org_id
      AND t.assigned_position = v_pos.key
      AND t.status::text IN ('todo', 'in_progress')
      AND (
        t.assigned_to IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.org_position_holders h2
          WHERE h2.position_id = v_pos.id
            AND h2.user_id = t.assigned_to
            AND (h2.ends_on IS NULL OR h2.ends_on > v_today)
            AND (h2.starts_on IS NULL OR h2.starts_on <= v_today)
        )
      )
    FOR UPDATE
  LOOP
    UPDATE public.tasks
       SET assigned_to = v_holder,
           assignee_name = v_name
     WHERE id = v_task.id;

    IF v_task.assigned_to IS NOT NULL THEN
      DELETE FROM public.task_assignees ta
       WHERE ta.task_id = v_task.id AND ta.user_id = v_task.assigned_to;
    END IF;
    INSERT INTO public.task_assignees (task_id, user_id, member_id, assignee_name)
    VALUES (v_task.id, v_holder, v_member, v_name)
    ON CONFLICT (task_id, user_id) DO NOTHING;

    INSERT INTO public.activity_events (org_id, actor_id, entity_type, entity_id, action, summary, metadata)
    VALUES (
      v_pos.org_id, p_actor, 'task', v_task.id, 'position_handoff',
      left(format('moved it to %s, the new %s', v_name, v_pos.title), 500),
      jsonb_build_object('position', v_pos.key, 'to_user_id', v_holder, 'from_user_id', v_task.assigned_to)
    );
    v_moved := v_moved + 1;
  END LOOP;

  -- One heads-up for the new holder (the insert-only "task assigned"
  -- trigger doesn't see reassignments).
  IF v_moved > 0 THEN
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    VALUES (
      v_holder, v_pos.org_id, 'task_due',
      left(format('%s open task%s moved to you', v_moved, CASE WHEN v_moved = 1 THEN '' ELSE 's' END), 200),
      left(format('You now hold %s, so its open tasks are yours.', v_pos.title), 500),
      '/tasks'
    );
  END IF;

  RETURN v_moved;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_position_tasks(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_position_tasks(uuid, uuid) TO service_role;

-- ── Backfill: holders match today's roles ────────────────────
-- Only role-backed positions (key = an officer role) are touched; positions
-- an admin created ("House Manager") are managed on the Positions screen.

-- 1. Seats for every officer role in use.
INSERT INTO public.org_positions (org_id, key, title, sort_order)
SELECT DISTINCT om.org_id, om.role::text,
  public.position_title_for_role(om.role::text),
  public.position_sort_for_role(om.role::text)
FROM public.org_members om
WHERE public.is_seat_eligible_status(om.status::text)
  AND public.is_officer_role(om.role::text)
  AND om.role::text ~ '^[a-z0-9_]{1,48}$'
ON CONFLICT (org_id, key) DO NOTHING;

-- 2. End seats whose holder no longer has the role (or left the chapter).
UPDATE public.org_position_holders h
   SET ends_on = greatest(public.org_today(h.org_id), coalesce(h.starts_on, public.org_today(h.org_id)))
  FROM public.org_positions p
 WHERE p.id = h.position_id
   AND public.is_role_position_key(p.key)
   AND h.user_id IS NOT NULL
   AND h.ends_on IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.org_members om
     WHERE om.org_id = h.org_id AND om.user_id = h.user_id
       AND om.role::text = p.key
       AND public.is_seat_eligible_status(om.status::text)
   );

-- Members who left the chapter also leave admin-created seats.
UPDATE public.org_position_holders h
   SET ends_on = greatest(public.org_today(h.org_id), coalesce(h.starts_on, public.org_today(h.org_id)))
 WHERE h.user_id IS NOT NULL
   AND h.ends_on IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.org_members om
     WHERE om.org_id = h.org_id AND om.user_id = h.user_id
       AND public.is_seat_eligible_status(om.status::text)
   );

-- 3. Seat everyone who has an officer role but no current seat.
INSERT INTO public.org_position_holders (org_id, position_id, user_id, member_id, starts_on)
SELECT om.org_id, p.id, om.user_id,
  (SELECT mp.id FROM public.member_profiles mp WHERE mp.org_id = om.org_id AND mp.user_id = om.user_id LIMIT 1),
  least(coalesce(om.joined_at::date, public.org_today(om.org_id)), public.org_today(om.org_id))
FROM public.org_members om
JOIN public.org_positions p ON p.org_id = om.org_id AND p.key = om.role::text
WHERE public.is_seat_eligible_status(om.status::text)
  AND public.is_officer_role(om.role::text)
  AND om.user_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.org_position_holders h
    WHERE h.position_id = p.id AND h.user_id = om.user_id AND h.ends_on IS NULL
  );

-- 4. Open position tasks move to today's holders.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT p.id
    FROM public.org_positions p
    JOIN public.tasks t ON t.org_id = p.org_id AND t.assigned_position = p.key
    WHERE t.status::text IN ('todo', 'in_progress')
  LOOP
    PERFORM public.sync_position_tasks(r.id, NULL);
  END LOOP;
END $$;

-- ── Trigger: role changes move the seat ──────────────────────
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

  -- Left the chapter (or can't hold a seat): leave every seat.
  IF NOT public.is_seat_eligible_status(NEW.status::text) THEN
    UPDATE public.org_position_holders h
       SET ends_on = greatest(v_today, coalesce(h.starts_on, v_today))
     WHERE h.org_id = NEW.org_id AND h.user_id = NEW.user_id
       AND (h.ends_on IS NULL OR h.ends_on > v_today);
  -- Role changed: leave the old role's seat.
  ELSIF v_old_key IS NOT NULL AND v_old_key IS DISTINCT FROM v_new_key THEN
    UPDATE public.org_position_holders h
       SET ends_on = greatest(v_today, coalesce(h.starts_on, v_today))
      FROM public.org_positions p
     WHERE p.id = h.position_id
       AND p.org_id = NEW.org_id AND p.key = v_old_key
       AND h.user_id = NEW.user_id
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
         AND h.ends_on = v_today
         AND coalesce(h.starts_on, v_today) <= v_today
         AND NOT EXISTS (
           SELECT 1 FROM public.org_position_holders h3
           WHERE h3.position_id = v_position AND h3.user_id = NEW.user_id AND h3.ends_on IS NULL
         );
      IF NOT FOUND THEN
        INSERT INTO public.org_position_holders (org_id, position_id, user_id, member_id, starts_on)
        VALUES (
          NEW.org_id, v_position, NEW.user_id,
          (SELECT mp.id FROM public.member_profiles mp WHERE mp.org_id = NEW.org_id AND mp.user_id = NEW.user_id LIMIT 1),
          v_today
        );
      END IF;
      -- Either write fires the holder trigger, which moves open tasks.
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_org_members_sync_positions() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_org_members_sync_positions ON public.org_members;
CREATE TRIGGER trg_org_members_sync_positions
  AFTER INSERT OR UPDATE OF role, status ON public.org_members
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_members_sync_positions();

-- ── Trigger: a seat changes hands → open tasks follow ────────
CREATE OR REPLACE FUNCTION public.trg_org_position_holders_sync_tasks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.sync_position_tasks(NEW.position_id, (SELECT auth.uid()));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_org_position_holders_sync_tasks() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_org_position_holders_sync_tasks ON public.org_position_holders;
CREATE TRIGGER trg_org_position_holders_sync_tasks
  AFTER INSERT OR UPDATE OF user_id, starts_on, ends_on ON public.org_position_holders
  FOR EACH ROW EXECUTE FUNCTION public.trg_org_position_holders_sync_tasks();

-- ── Trigger: a task assigned to a seat starts with its holder ─
-- The API already does this; the trigger covers every other writer (event
-- plans, imports) so a position task is never left unassigned while the
-- seat is filled.
CREATE OR REPLACE FUNCTION public.trg_tasks_fill_position_holder()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_holder uuid;
  v_name text;
BEGIN
  IF NEW.assigned_position IS NULL OR NEW.assigned_to IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.assigned_position IS NOT DISTINCT FROM OLD.assigned_position THEN
    RETURN NEW;
  END IF;
  SELECT u INTO v_holder FROM public.org_position_user_ids(NEW.org_id, NEW.assigned_position) AS u LIMIT 1;
  IF v_holder IS NULL THEN RETURN NEW; END IF;
  SELECT mp.full_name INTO v_name FROM public.member_profiles mp
  WHERE mp.org_id = NEW.org_id AND mp.user_id = v_holder LIMIT 1;
  NEW.assigned_to := v_holder;
  NEW.assignee_name := coalesce(NEW.assignee_name, v_name);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_tasks_fill_position_holder() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_tasks_fill_position_holder ON public.tasks;
CREATE TRIGGER trg_tasks_fill_position_holder
  BEFORE INSERT OR UPDATE OF assigned_position, assigned_to ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.trg_tasks_fill_position_holder();

COMMENT ON FUNCTION public.sync_position_tasks(uuid, uuid) IS
  'Moves open tasks assigned to a position to its current holder and logs it on the task timeline.';
COMMENT ON COLUMN public.tasks.assigned_position IS
  'org_positions.key that owns the task; assigned_to follows whoever holds the position.';
