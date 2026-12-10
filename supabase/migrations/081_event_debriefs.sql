-- 081: event debriefs. Additive and re-runnable.
-- After an event, officers record what happened: real attendance, what went
-- well, what to change, whether anything needs an incident report. One per
-- event; officers only (it can mention people and problems).

CREATE TABLE IF NOT EXISTS public.event_debriefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  event_id uuid NOT NULL UNIQUE REFERENCES public.events(id) ON DELETE CASCADE,
  actual_attendance int CHECK (actual_attendance IS NULL OR actual_attendance >= 0),
  went_well text CHECK (went_well IS NULL OR char_length(went_well) <= 4000),
  to_improve text CHECK (to_improve IS NULL OR char_length(to_improve) <= 4000),
  had_incident boolean NOT NULL DEFAULT false,
  incident_report_id uuid REFERENCES public.incident_reports(id) ON DELETE SET NULL,
  submitted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_event_debriefs_org ON public.event_debriefs(org_id);
CREATE INDEX IF NOT EXISTS idx_event_debriefs_incident ON public.event_debriefs(incident_report_id);
CREATE INDEX IF NOT EXISTS idx_event_debriefs_submitted_by ON public.event_debriefs(submitted_by);

ALTER TABLE public.event_debriefs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_debriefs_select ON public.event_debriefs;
CREATE POLICY event_debriefs_select ON public.event_debriefs FOR SELECT TO authenticated
  USING (public.is_org_officer(org_id));
DROP POLICY IF EXISTS event_debriefs_insert ON public.event_debriefs;
CREATE POLICY event_debriefs_insert ON public.event_debriefs FOR INSERT TO authenticated
  WITH CHECK (public.is_org_officer(org_id) AND submitted_by = (SELECT auth.uid()));
DROP POLICY IF EXISTS event_debriefs_update ON public.event_debriefs;
CREATE POLICY event_debriefs_update ON public.event_debriefs FOR UPDATE TO authenticated
  USING (public.is_org_officer(org_id)) WITH CHECK (public.is_org_officer(org_id));

DROP TRIGGER IF EXISTS trg_event_debriefs_updated ON public.event_debriefs;
CREATE TRIGGER trg_event_debriefs_updated BEFORE UPDATE ON public.event_debriefs
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.event_debriefs IS
  'Officer debrief after an event (one per event). Can link to the incident report it led to.';
