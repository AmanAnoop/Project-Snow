-- 362: a task and the people it is for are saved in one step (#246).
--
-- Either all of it is saved or none of it: a new task never exists without its
-- people, and a change that fails leaves the people who were there. Two tries
-- with the same id wait for each other, and the second one is refused.
-- Both run as the person asking, so the rules on both tables apply as before.
-- Safe to run twice.

-- The columns sent, as a list, without the ones nobody picks for themselves later.
CREATE OR REPLACE FUNCTION public.task_columns(p_values jsonb, p_without text[], p_format text)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT string_agg(format(p_format, k), ', ' ORDER BY k) FROM jsonb_object_keys(p_values) AS k WHERE k <> ALL (p_without);
$$;

CREATE OR REPLACE FUNCTION public.save_task_people(p_task_id uuid, p_people jsonb)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  DELETE FROM public.task_assignees WHERE task_id = p_task_id;
  INSERT INTO public.task_assignees (task_id, user_id, member_id, assignee_name)
  SELECT p_task_id, p.user_id, p.member_id, p.assignee_name
  FROM jsonb_to_recordset(p_people) AS p(user_id uuid, member_id uuid, assignee_name text)
  -- Someone without an account is kept by their roster entry. A bare name is only on the task.
  WHERE p.user_id IS NOT NULL OR p.member_id IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.create_task(p_task jsonb, p_people jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_task public.tasks;
BEGIN
  EXECUTE format('INSERT INTO public.tasks (%s) SELECT %s FROM jsonb_populate_record(NULL::public.tasks, $1) AS r RETURNING *',
    public.task_columns(p_task, '{}', '%I'), public.task_columns(p_task, '{}', 'r.%I'))
  INTO v_task USING p_task;
  PERFORM public.save_task_people(v_task.id, p_people);
  RETURN to_jsonb(v_task);
END;
$$;

-- p_people is null when who it is for stays the same.
CREATE OR REPLACE FUNCTION public.change_task(p_task_id uuid, p_changes jsonb, p_people jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_task public.tasks;
  v_set text := public.task_columns(p_changes, ARRAY['id', 'org_id', 'created_by', 'created_at'], '%1$I = r.%1$I');
BEGIN
  -- The update holds the task, so two changes at once are made one after the other.
  EXECUTE format('UPDATE public.tasks t SET %s FROM jsonb_populate_record(NULL::public.tasks, $1) AS r WHERE t.id = $2 RETURNING t.*',
    coalesce(v_set, 'updated_at = now()'))
  INTO v_task USING p_changes, p_task_id;
  IF v_task.id IS NULL THEN
    RAISE EXCEPTION 'This task can''t be changed. It may have been removed.' USING ERRCODE = 'P0001';
  END IF;
  IF p_people IS NOT NULL THEN PERFORM public.save_task_people(p_task_id, p_people); END IF;
  RETURN to_jsonb(v_task);
END;
$$;

REVOKE ALL ON FUNCTION public.task_columns(jsonb, text[], text), public.save_task_people(uuid, jsonb), public.create_task(jsonb, jsonb), public.change_task(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.task_columns(jsonb, text[], text), public.save_task_people(uuid, jsonb), public.create_task(jsonb, jsonb), public.change_task(uuid, jsonb, jsonb) TO authenticated, service_role;
