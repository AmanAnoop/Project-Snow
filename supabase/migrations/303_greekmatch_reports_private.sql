-- GreekMatch reports are for the TouseOS platform team, who read them with the
-- server key. The chapter's officers read the rest of its activity log, but
-- not these, whoever a report is about. Nobody signed in can read, change or
-- remove one. Safe to run again.

DROP POLICY IF EXISTS audit_logs_reports_private ON public.audit_logs;
CREATE POLICY audit_logs_reports_private ON public.audit_logs AS RESTRICTIVE FOR SELECT
  USING (action IS DISTINCT FROM 'greekmatch_report');

DROP POLICY IF EXISTS audit_logs_reports_kept ON public.audit_logs;
CREATE POLICY audit_logs_reports_kept ON public.audit_logs AS RESTRICTIVE FOR UPDATE
  USING (action IS DISTINCT FROM 'greekmatch_report');

DROP POLICY IF EXISTS audit_logs_reports_undeleted ON public.audit_logs;
CREATE POLICY audit_logs_reports_undeleted ON public.audit_logs AS RESTRICTIVE FOR DELETE
  USING (action IS DISTINCT FROM 'greekmatch_report');
