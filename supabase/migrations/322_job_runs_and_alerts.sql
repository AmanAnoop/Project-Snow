-- 322: scheduled jobs record what they did and why they failed, and a job that
-- fails or stops running reaches a person.
--
--   scheduled_job_runs.counts   the numbers a run ended with
--   scheduled_job_runs.error    why it failed, for the platform's staff
--   scheduled_job_alerts.reason 'late' or 'failed'
--
-- An alert opens as soon as the latest run failed, and closes when a run
-- completes. announce_scheduled_job_alerts() puts a notice in each staff
-- member's notifications, once for each alert. Server only. Additive, safe to
-- run twice.
ALTER TABLE public.scheduled_job_runs ADD COLUMN IF NOT EXISTS counts jsonb, ADD COLUMN IF NOT EXISTS error text;
ALTER TABLE public.scheduled_job_alerts ADD COLUMN IF NOT EXISTS reason text NOT NULL DEFAULT 'late', ADD COLUMN IF NOT EXISTS told_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'scheduled_job_alerts_reason_check') THEN
    ALTER TABLE public.scheduled_job_alerts ADD CONSTRAINT scheduled_job_alerts_reason_check CHECK (reason IN ('late', 'failed'));
  END IF;
END $$;

-- The function from 226, which now also looks at how the latest run ended.
CREATE OR REPLACE FUNCTION public.record_scheduled_job_alert(p_job text, p_deadline timestamptz)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  latest timestamptz;
  monitoring_started timestamptz;
  failed boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_job, 130));
  INSERT INTO public.scheduled_job_monitoring(job) VALUES (p_job) ON CONFLICT DO NOTHING;
  SELECT started_at INTO monitoring_started FROM public.scheduled_job_monitoring WHERE job = p_job;
  SELECT max(finished_at) INTO latest
  FROM public.scheduled_job_runs WHERE job = p_job AND outcome = 'completed';
  failed := EXISTS (
    SELECT 1 FROM public.scheduled_job_runs
    WHERE job = p_job AND outcome = 'failed' AND finished_at > COALESCE(latest, '-infinity'));

  IF NOT failed THEN
    IF latest >= p_deadline THEN
      UPDATE public.scheduled_job_alerts SET resolved_at = now()
      WHERE job = p_job AND resolved_at IS NULL;
      RETURN false;
    END IF;
    IF latest IS NULL AND monitoring_started >= p_deadline THEN RETURN false; END IF;
  END IF;
  INSERT INTO public.scheduled_job_alerts(job, reason) VALUES (p_job, CASE WHEN failed THEN 'failed' ELSE 'late' END)
    ON CONFLICT (job) WHERE resolved_at IS NULL DO NOTHING;
  RETURN true;
END;
$$;

-- Notices for open alerts nobody has been told about. The notice and the mark
-- that it was sent are saved together, and only when someone was there to get
-- it. A job that keeps failing and recovering is told at most every six hours.
CREATE OR REPLACE FUNCTION public.announce_scheduled_job_alerts(p_staff_emails text[])
RETURNS TABLE (job text, reason text, title text, user_ids uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE
  a record;
  v_staff uuid[];
  v_title text;
BEGIN
  SELECT array_agg(u.id) INTO v_staff FROM auth.users u
  WHERE lower(u.email) = ANY (SELECT lower(btrim(e)) FROM unnest(p_staff_emails) e) AND u.email_confirmed_at IS NOT NULL;
  IF v_staff IS NULL THEN RETURN; END IF;

  FOR a IN
    SELECT o.id, o.job, o.reason FROM public.scheduled_job_alerts o
    WHERE o.resolved_at IS NULL AND o.told_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.scheduled_job_alerts e WHERE e.job = o.job AND e.told_at > now() - interval '6 hours')
    ORDER BY o.opened_at FOR UPDATE SKIP LOCKED
  LOOP
    v_title := CASE a.reason WHEN 'failed' THEN 'A scheduled job failed' ELSE 'A scheduled job stopped running' END;
    INSERT INTO public.notifications (user_id, org_id, type, title, body, link)
    SELECT s, NULL, 'scheduled_job', v_title,
      replace(a.job, '-', ' ') || '. Open Platform admin, then Operations, to see what happened.', '/platform-admin'
    FROM unnest(v_staff) AS s;
    UPDATE public.scheduled_job_alerts SET told_at = now() WHERE id = a.id;
    job := a.job; reason := a.reason; title := v_title; user_ids := v_staff;
    RETURN NEXT;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.record_scheduled_job_alert(text, timestamptz), public.announce_scheduled_job_alerts(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_scheduled_job_alert(text, timestamptz), public.announce_scheduled_job_alerts(text[]) TO service_role;
