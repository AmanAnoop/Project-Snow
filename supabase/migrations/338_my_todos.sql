-- 338: a member's to-dos in one read, instead of up to fifteen.
--
-- my_todos() runs as the person asking, so every access rule still applies: it
-- shows nothing they couldn't read table by table. Additive, safe to run twice.
CREATE INDEX IF NOT EXISTS idx_form_responses_member_form ON public.form_responses(member_id, form_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_requests_org_status ON public.maintenance_requests(org_id, status);

CREATE OR REPLACE FUNCTION public.my_todos(p_org_id uuid, p_member_id uuid, p_today date)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH me AS (
    SELECT m.id, m.membership_status, greatest(coalesce(m.forms_required, 0) - coalesce(m.forms_completed, 0), 0) AS forms_left
    FROM public.member_profiles m WHERE m.id = p_member_id AND m.org_id = p_org_id),
  signed AS (
    SELECT r.form_id FROM public.form_responses r WHERE r.member_id = p_member_id AND r.superseded_at IS NULL),
  goal AS (
    SELECT coalesce(
      (SELECT nullif(o.weekly_goal, 0) FROM public.study_hours_goal_overrides o WHERE o.org_id = p_org_id AND o.member_id = p_member_id LIMIT 1),
      (SELECT CASE WHEN g.settings ->> 'study_hours_weekly_goal' ~ '^\d+(\.\d+)?$' THEN (g.settings ->> 'study_hours_weekly_goal')::numeric END FROM public.organizations g WHERE g.id = p_org_id),
      0) AS hours)
  SELECT jsonb_build_object(
    'tasks', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.due_date NULLS LAST), '[]') FROM (
      SELECT x.id, x.title, x.due_date, x.status FROM public.tasks x
      WHERE x.org_id = p_org_id AND x.status NOT IN ('done', 'cancelled')
        AND (x.assigned_to = (SELECT auth.uid()) OR x.id IN (SELECT a.task_id FROM public.task_assignees a WHERE a.user_id = (SELECT auth.uid())))
      ORDER BY x.due_date NULLS LAST, x.id LIMIT 100) t),
    'forms_left', (SELECT forms_left FROM me),
    'nme', (SELECT jsonb_build_object('total', count(*), 'done', count(p.module_id)) FROM me
      JOIN public.nme_modules n ON n.org_id = p_org_id AND n.is_required
      LEFT JOIN public.nme_progress p ON p.module_id = n.id AND p.member_id = me.id AND p.completed
      WHERE me.membership_status = 'new_member' HAVING count(*) > 0),
    'rsvps', (SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.starts_at), '[]') FROM me, LATERAL (
      SELECT v.id, v.title, v.starts_at FROM public.events v
      WHERE v.org_id = p_org_id AND v.starts_at >= now() AND v.starts_at <= now() + interval '14 days'
        AND v.rsvp_enabled IS NOT FALSE AND coalesce(v.status::text, '') NOT IN ('draft', 'cancelled')
        AND NOT EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v.id AND r.member_id = me.id)
      ORDER BY v.starts_at LIMIT 5) e),
    'event_forms', (SELECT coalesce(jsonb_agg(to_jsonb(f)), '[]') FROM (
      SELECT x.id, x.title, v.starts_at FROM me
      JOIN public.event_rsvps r ON r.member_id = me.id AND r.status = 'going'
      JOIN public.events v ON v.id = r.event_id AND v.org_id = p_org_id AND v.starts_at >= now()
      JOIN public.forms x ON x.event_id = v.id
      WHERE x.id NOT IN (SELECT form_id FROM signed)
      UNION ALL
      SELECT t.waiver_form_id, 'Trip waiver — ' || t.name, (t.start_date + time '12:00') AT TIME ZONE 'UTC' FROM me
      JOIN public.greek_trip_rsvps r ON r.member_id = me.id AND r.status = 'attending'
      JOIN public.greek_travel_trips t ON t.id = r.trip_id AND t.org_id = p_org_id AND t.start_date >= p_today AND t.waiver_form_id IS NOT NULL
      WHERE t.waiver_form_id NOT IN (SELECT form_id FROM signed)) f),
    'obligations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'description', o.description, 'due_date', o.due_date) ORDER BY o.due_date NULLS LAST), '[]')
      FROM public.sanction_obligations o WHERE o.org_id = p_org_id AND o.member_id = p_member_id AND o.status = 'open' AND o.kind <> 'fine'),
    'study', (SELECT jsonb_build_object('goal', goal.hours, 'logged', (
      SELECT coalesce(sum(s.hours), 0) FROM public.study_hours s
      WHERE s.member_id = p_member_id AND s.session_date BETWEEN p_today - (extract(isodow FROM p_today)::int - 1) AND p_today))
      FROM goal, me WHERE goal.hours > 0));
$$;
REVOKE ALL ON FUNCTION public.my_todos(uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_todos(uuid, uuid, date) TO authenticated, service_role;
