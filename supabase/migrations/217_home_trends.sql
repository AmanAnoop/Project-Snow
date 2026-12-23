-- 217: Home trend charts counted in the database.
--
-- Before: Home loaded up to 400 photo rows and 200 announcement rows for the
-- last 30 days and counted them in the app, so busy chapters saw numbers cut
-- off at the limit. Attendance loaded every RSVP row for every event.
-- After: one call returns the weekly counts and the per-event attendance.
--
-- Runs with the caller's own access (SECURITY INVOKER), so it counts only what
-- that person could already read.
--
-- Safe to run twice.

CREATE OR REPLACE FUNCTION public.home_trends(p_org_id uuid, p_weeks int DEFAULT 5, p_events int DEFAULT 8)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH tz AS (
    SELECT coalesce((SELECT o.timezone FROM public.organizations o WHERE o.id = p_org_id), 'America/Chicago') AS name
  ),
  weeks AS (
    SELECT (date_trunc('week', (now() AT TIME ZONE tz.name)) - make_interval(weeks => g))::date AS week_start
    FROM tz, generate_series(0, least(greatest(coalesce(p_weeks, 5), 1), 26) - 1) g
  ),
  bounds AS (
    SELECT w.week_start,
           (w.week_start::timestamp AT TIME ZONE tz.name) AS starts,
           ((w.week_start + 7)::timestamp AT TIME ZONE tz.name) AS ends
    FROM weeks w, tz
  ),
  engagement AS (
    SELECT b.week_start,
           (SELECT count(*) FROM public.photos p
             WHERE p.org_id = p_org_id AND p.created_at >= b.starts AND p.created_at < b.ends) AS photos,
           (SELECT count(*) FROM public.announcements a
             WHERE a.org_id = p_org_id AND a.created_at >= b.starts AND a.created_at < b.ends) AS announcements
    FROM bounds b
  ),
  past_events AS (
    SELECT e.id, e.title, e.starts_at
    FROM public.events e
    WHERE e.org_id = p_org_id AND e.starts_at < now()
    ORDER BY e.starts_at DESC
    LIMIT least(greatest(coalesce(p_events, 8), 1), 52)
  ),
  attendance AS (
    SELECT pe.id, pe.title, pe.starts_at,
           count(r.id) AS total,
           count(r.id) FILTER (WHERE r.checked_in) AS checked_in
    FROM past_events pe
    LEFT JOIN public.event_rsvps r ON r.event_id = pe.id
    GROUP BY pe.id, pe.title, pe.starts_at
  )
  SELECT jsonb_build_object(
    'engagement', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'week_start', e.week_start, 'photos', e.photos, 'announcements', e.announcements)
             ORDER BY e.week_start)
      FROM engagement e), '[]'::jsonb),
    'attendance', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'event_id', a.id, 'title', a.title, 'starts_at', a.starts_at,
               'total', a.total, 'checked_in', a.checked_in)
             ORDER BY a.starts_at)
      FROM attendance a), '[]'::jsonb),
    'events_total', (SELECT count(*) FROM public.events e WHERE e.org_id = p_org_id)
  );
$$;

REVOKE ALL ON FUNCTION public.home_trends(uuid, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.home_trends(uuid, int, int) TO authenticated, service_role;
