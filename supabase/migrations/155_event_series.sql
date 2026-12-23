-- 155: repeating events, such as the weekly chapter meeting (Agent 08).
-- Additive and safe to run twice.
--
-- A repeating event is created as one event per week, all sharing series_id
-- (the first event's id), so each meeting keeps its own RSVPs, check-ins and
-- notes and can be moved or cancelled on its own. Nothing else changes: the
-- same row rules and risk holds apply to every event in the series.

ALTER TABLE public.events ADD COLUMN IF NOT EXISTS series_id uuid;
CREATE INDEX IF NOT EXISTS idx_events_series ON public.events(series_id) WHERE series_id IS NOT NULL;
