CREATE TABLE IF NOT EXISTS public.scheduled_job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  outcome text NOT NULL DEFAULT 'running' CHECK (outcome IN ('running', 'completed', 'failed'))
);
CREATE INDEX IF NOT EXISTS scheduled_job_runs_latest ON public.scheduled_job_runs (job, started_at DESC);
CREATE INDEX IF NOT EXISTS scheduled_job_runs_success ON public.scheduled_job_runs (job, finished_at DESC)
  WHERE outcome = 'completed';

CREATE TABLE IF NOT EXISTS public.scheduled_job_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job text NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_job_one_open_alert ON public.scheduled_job_alerts (job)
  WHERE resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS public.scheduled_job_notifications (
  job text NOT NULL,
  occurrence text NOT NULL,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (job, occurrence, org_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.scheduled_job_monitoring (
  job text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.scheduled_job_monitoring ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_job_monitoring FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.scheduled_job_monitoring TO service_role;

ALTER TABLE public.scheduled_job_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_job_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_job_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_job_runs, public.scheduled_job_alerts, public.scheduled_job_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.scheduled_job_runs TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.scheduled_job_alerts TO service_role;
GRANT SELECT, INSERT ON public.scheduled_job_notifications TO service_role;

CREATE OR REPLACE FUNCTION public.record_scheduled_job_alert(p_job text, p_deadline timestamptz)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  latest timestamptz;
  monitoring_started timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_job, 130));
  INSERT INTO public.scheduled_job_monitoring(job) VALUES (p_job) ON CONFLICT DO NOTHING;
  SELECT started_at INTO monitoring_started FROM public.scheduled_job_monitoring WHERE job = p_job;
  SELECT max(finished_at) INTO latest
  FROM public.scheduled_job_runs WHERE job = p_job AND outcome = 'completed';

  IF latest >= p_deadline THEN
    UPDATE public.scheduled_job_alerts SET resolved_at = now()
    WHERE job = p_job AND resolved_at IS NULL;
    RETURN false;
  END IF;
  IF latest IS NULL AND monitoring_started >= p_deadline THEN RETURN false; END IF;
  INSERT INTO public.scheduled_job_alerts(job) VALUES (p_job)
    ON CONFLICT (job) WHERE resolved_at IS NULL DO NOTHING;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_scheduled_job_notification(
  p_job text, p_occurrence text, p_org_id uuid, p_user_id uuid,
  p_type text, p_title text, p_body text, p_link text
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.org_members
    WHERE org_id = p_org_id AND user_id = p_user_id AND status NOT IN ('removed', 'pending_invite')
  ) THEN RETURN false; END IF;

  INSERT INTO public.scheduled_job_notifications(job, occurrence, org_id, user_id)
  VALUES (p_job, p_occurrence, p_org_id, p_user_id)
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public.notifications(org_id, user_id, type, title, body, link)
  VALUES (p_org_id, p_user_id, p_type, p_title, p_body,
    CASE WHEN p_link LIKE '/%' AND p_link NOT LIKE '//%' THEN p_link ELSE NULL END);
  RETURN true;
END;
$$;

CREATE TABLE IF NOT EXISTS public.recurring_task_runs (
  task_id uuid PRIMARY KEY REFERENCES public.tasks(id) ON DELETE CASCADE
);
ALTER TABLE public.recurring_task_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recurring_task_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.recurring_task_runs TO service_role;

CREATE OR REPLACE FUNCTION public.clone_completed_tasks()
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  processed integer;
  scan_since timestamptz;
BEGIN
  SELECT LEAST(now() - interval '8 days', COALESCE(
    (SELECT max(finished_at) FROM public.scheduled_job_runs WHERE job = 'recurring-tasks' AND outcome = 'completed'),
    (SELECT started_at FROM public.scheduled_job_monitoring WHERE job = 'recurring-tasks'),
    now()
  )) INTO scan_since;
  WITH batch AS (
    SELECT t.* FROM public.tasks AS t
    WHERE t.is_recurring AND t.status = 'done'
      AND t.completed_at >= scan_since
      AND NOT EXISTS (SELECT 1 FROM public.recurring_task_runs AS r WHERE r.task_id = t.id)
    ORDER BY t.id LIMIT 100 FOR UPDATE SKIP LOCKED
  ), claimed AS (
    INSERT INTO public.recurring_task_runs(task_id)
    SELECT id FROM batch ON CONFLICT DO NOTHING RETURNING task_id
  ), added AS (
    INSERT INTO public.tasks(org_id, title, description, status, priority, due_date,
      assigned_to, assignee_name, tags, is_recurring, created_by, assigned_position)
    SELECT b.org_id, b.title, b.description, 'todo', b.priority, b.due_date + 7,
      b.assigned_to, b.assignee_name, b.tags, true, b.created_by, b.assigned_position
    FROM batch AS b JOIN claimed AS c ON c.task_id = b.id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.tasks AS candidate
      WHERE candidate.org_id = b.org_id AND candidate.title = b.title
        AND candidate.is_recurring AND candidate.created_at > b.completed_at
        AND candidate.due_date IS NOT DISTINCT FROM b.due_date + 7
    )
  ) SELECT count(*)::integer INTO processed FROM claimed;
  RETURN processed;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.clone_completed_tasks() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clone_completed_tasks() TO service_role;

REVOKE EXECUTE ON FUNCTION public.record_scheduled_job_alert(text, timestamptz),
  public.create_scheduled_job_notification(text, text, uuid, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_scheduled_job_alert(text, timestamptz),
  public.create_scheduled_job_notification(text, text, uuid, uuid, text, text, text, text)
  TO service_role;
