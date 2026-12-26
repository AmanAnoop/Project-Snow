-- One automatic points award per member and source: an event check-in or an
-- approved point request. Two scans or two approvals at once give one award.
-- Entries already there have no source and are left as they are, so this runs
-- on data that has repeats. Safe to run again.

ALTER TABLE public.member_point_entries ADD COLUMN IF NOT EXISTS source_key text;

COMMENT ON COLUMN public.member_point_entries.source_key IS
  'What an automatic award came from, such as checkin:<event id>. Empty for manual entries.';

CREATE UNIQUE INDEX IF NOT EXISTS member_point_entries_once
  ON public.member_point_entries (org_id, member_id, source_key)
  WHERE source_key IS NOT NULL;
