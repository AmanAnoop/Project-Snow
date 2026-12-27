-- Reporting someone also blocks them for the person reporting, in the same
-- step as the report, so it cannot be left half done. The reported person is
-- not told. Safe to run again.

CREATE OR REPLACE FUNCTION public.greekmatch_report_blocks()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_reported uuid;
BEGIN
  IF NEW.resource_id ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN
    SELECT u.id INTO v_reported FROM auth.users u WHERE u.id = NEW.resource_id::uuid;
  END IF;
  IF v_reported IS NOT NULL AND NEW.actor_id IS NOT NULL AND v_reported <> NEW.actor_id THEN
    INSERT INTO public.greekmatch_blocks (blocker_id, blocked_id) VALUES (NEW.actor_id, v_reported)
    ON CONFLICT (blocker_id, blocked_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greekmatch_report_blocks() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_greekmatch_report_blocks ON public.audit_logs;
CREATE TRIGGER trg_greekmatch_report_blocks AFTER INSERT ON public.audit_logs
  FOR EACH ROW WHEN (NEW.action = 'greekmatch_report')
  EXECUTE FUNCTION public.greekmatch_report_blocks();
