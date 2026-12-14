-- 079: template-driven risk model + event hub links.
-- Additive and re-runnable. Existing boolean checklists are copied into items
-- (the boolean columns stay; dropping them needs approval — see PLAN.md).
-- Templates mirror lib/risk-model.ts (tests/unit/risk-model.test.ts checks).

-- ── Event hub links ──────────────────────────────────────────
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS expected_attendance int CHECK (expected_attendance IS NULL OR expected_attendance >= 0),
  ADD COLUMN IF NOT EXISTS off_campus boolean NOT NULL DEFAULT false;

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS assigned_position text,
  ADD COLUMN IF NOT EXISTS blueprint_key text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_event_blueprint
  ON public.tasks(event_id, blueprint_key) WHERE blueprint_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_event ON public.tasks(event_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned_position ON public.tasks(org_id, assigned_position) WHERE assigned_position IS NOT NULL;

ALTER TABLE public.forms
  ADD COLUMN IF NOT EXISTS event_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS blueprint_key text;
CREATE INDEX IF NOT EXISTS idx_forms_event ON public.forms(event_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_forms_event_blueprint
  ON public.forms(event_id, blueprint_key) WHERE blueprint_key IS NOT NULL;

ALTER TABLE public.greek_travel_trips
  ADD COLUMN IF NOT EXISTS event_id uuid REFERENCES public.events(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_greek_travel_trips_event ON public.greek_travel_trips(event_id);

ALTER TABLE public.reimbursements
  ADD COLUMN IF NOT EXISTS budget_line_id uuid REFERENCES public.budget_lines(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_reimbursements_budget_line ON public.reimbursements(budget_line_id);

CREATE INDEX IF NOT EXISTS idx_budgets_event ON public.budgets(event_id);

ALTER TABLE public.risk_checklists
  ADD COLUMN IF NOT EXISTS tier text CHECK (tier IS NULL OR tier IN ('low', 'high')),
  ADD COLUMN IF NOT EXISTS template_model boolean NOT NULL DEFAULT false;

-- ── Templates ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.risk_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key ~ '^[a-z0-9_]{1,48}$'),
  title text NOT NULL,
  conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_risk_templates_key
  ON public.risk_templates(coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), key);
CREATE INDEX IF NOT EXISTS idx_risk_templates_org ON public.risk_templates(org_id);

CREATE TABLE IF NOT EXISTS public.risk_template_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES public.risk_templates(id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key ~ '^[a-z0-9_]{1,48}$'),
  label text NOT NULL,
  description text,
  required boolean NOT NULL DEFAULT true,
  proof_kind text NOT NULL DEFAULT 'none' CHECK (proof_kind IN ('none', 'file', 'note', 'people')),
  sort_order int NOT NULL DEFAULT 0,
  UNIQUE (template_id, key)
);
CREATE INDEX IF NOT EXISTS idx_risk_template_items_template ON public.risk_template_items(template_id);

-- ── Checklist items (with proof) and approvals ───────────────
CREATE TABLE IF NOT EXISTS public.risk_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  checklist_id uuid NOT NULL REFERENCES public.risk_checklists(id) ON DELETE CASCADE,
  template_item_id uuid REFERENCES public.risk_template_items(id) ON DELETE SET NULL,
  section text NOT NULL,
  section_title text NOT NULL,
  key text NOT NULL,
  label text NOT NULL,
  description text,
  required boolean NOT NULL DEFAULT true,
  proof_kind text NOT NULL DEFAULT 'none' CHECK (proof_kind IN ('none', 'file', 'note', 'people')),
  min_people int NOT NULL DEFAULT 0,
  done boolean NOT NULL DEFAULT false,
  proof_url text,
  proof_note text,
  people text[] NOT NULL DEFAULT '{}',
  completed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  completed_at timestamptz,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (checklist_id, key)
);
CREATE INDEX IF NOT EXISTS idx_risk_checklist_items_checklist ON public.risk_checklist_items(checklist_id);
CREATE INDEX IF NOT EXISTS idx_risk_checklist_items_org ON public.risk_checklist_items(org_id);
CREATE INDEX IF NOT EXISTS idx_risk_checklist_items_template_item ON public.risk_checklist_items(template_item_id);
CREATE INDEX IF NOT EXISTS idx_risk_checklist_items_completed_by ON public.risk_checklist_items(completed_by);

CREATE TABLE IF NOT EXISTS public.risk_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  checklist_id uuid NOT NULL REFERENCES public.risk_checklists(id) ON DELETE CASCADE,
  approval_role text NOT NULL CHECK (approval_role IN ('risk_manager', 'president', 'advisor')),
  approved_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  approved_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (checklist_id, approval_role)
);
CREATE INDEX IF NOT EXISTS idx_risk_approvals_checklist ON public.risk_approvals(checklist_id);
CREATE INDEX IF NOT EXISTS idx_risk_approvals_org ON public.risk_approvals(org_id);
CREATE INDEX IF NOT EXISTS idx_risk_approvals_approved_by ON public.risk_approvals(approved_by);

-- ── RLS ──────────────────────────────────────────────────────
ALTER TABLE public.risk_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_template_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_checklist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS risk_templates_select ON public.risk_templates;
CREATE POLICY risk_templates_select ON public.risk_templates FOR SELECT TO authenticated
  USING (org_id IS NULL OR public.is_org_member(org_id));
DROP POLICY IF EXISTS risk_templates_write ON public.risk_templates;
CREATE POLICY risk_templates_write ON public.risk_templates FOR ALL TO authenticated
  USING (org_id IS NOT NULL AND public.is_org_admin(org_id))
  WITH CHECK (org_id IS NOT NULL AND public.is_org_admin(org_id));

DROP POLICY IF EXISTS risk_template_items_select ON public.risk_template_items;
CREATE POLICY risk_template_items_select ON public.risk_template_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.risk_templates t WHERE t.id = template_id
                 AND (t.org_id IS NULL OR public.is_org_member(t.org_id))));
DROP POLICY IF EXISTS risk_template_items_write ON public.risk_template_items;
CREATE POLICY risk_template_items_write ON public.risk_template_items FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.risk_templates t WHERE t.id = template_id
                 AND t.org_id IS NOT NULL AND public.is_org_admin(t.org_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.risk_templates t WHERE t.id = template_id
                 AND t.org_id IS NOT NULL AND public.is_org_admin(t.org_id)));

DROP POLICY IF EXISTS risk_checklist_items_select ON public.risk_checklist_items;
CREATE POLICY risk_checklist_items_select ON public.risk_checklist_items FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
DROP POLICY IF EXISTS risk_checklist_items_insert ON public.risk_checklist_items;
CREATE POLICY risk_checklist_items_insert ON public.risk_checklist_items FOR INSERT TO authenticated
  WITH CHECK (public.is_org_officer(org_id));
DROP POLICY IF EXISTS risk_checklist_items_update ON public.risk_checklist_items;
CREATE POLICY risk_checklist_items_update ON public.risk_checklist_items FOR UPDATE TO authenticated
  USING (public.is_org_officer(org_id)) WITH CHECK (public.is_org_officer(org_id));
DROP POLICY IF EXISTS risk_checklist_items_delete ON public.risk_checklist_items;
CREATE POLICY risk_checklist_items_delete ON public.risk_checklist_items FOR DELETE TO authenticated
  USING (public.is_org_admin(org_id));

DROP POLICY IF EXISTS risk_approvals_select ON public.risk_approvals;
CREATE POLICY risk_approvals_select ON public.risk_approvals FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));
-- An approval can only be given by someone holding the matching role, as themselves.
DROP POLICY IF EXISTS risk_approvals_insert ON public.risk_approvals;
CREATE POLICY risk_approvals_insert ON public.risk_approvals FOR INSERT TO authenticated
  WITH CHECK (
    approved_by = (SELECT auth.uid())
    AND (
      (approval_role = 'risk_manager' AND public.org_role_in(org_id, ARRAY['risk_manager', 'president', 'owner']))
      OR (approval_role = 'president' AND public.org_role_in(org_id, ARRAY['president', 'owner']))
      OR (approval_role = 'advisor' AND public.org_role_in(org_id, ARRAY['advisor']))
    )
  );
DROP POLICY IF EXISTS risk_approvals_delete ON public.risk_approvals;
CREATE POLICY risk_approvals_delete ON public.risk_approvals FOR DELETE TO authenticated
  USING (approved_by = (SELECT auth.uid()));

-- ── Seed the shared templates ────────────────────────────────
INSERT INTO public.risk_templates (org_id, key, title, conditions, sort_order)
SELECT NULL, v.key, v.title, v.conditions, v.sort_order
FROM (VALUES
  ('base', 'Every event', '{}'::jsonb, 0),
  ('alcohol', 'Alcohol', '{"alcohol": true}'::jsonb, 1),
  ('offsite', 'Off campus', '{"off_campus": true}'::jsonb, 2),
  ('large', 'More than 100 guests', '{"min_attendance": 101}'::jsonb, 3),
  ('social', 'Social', '{"event_types": ["mixer","date_party","formal","brotherhood","sisterhood"]}'::jsonb, 4),
  ('philanthropy', 'Philanthropy', '{"event_types": ["philanthropy","fundraiser","service","volunteer"]}'::jsonb, 5),
  ('tailgate', 'Tailgate', '{"event_types": ["tailgate"]}'::jsonb, 6),
  ('travel', 'Retreat or travel', '{"event_types": ["retreat","travel","tournament"]}'::jsonb, 7),
  ('recruitment', 'Recruitment', '{"event_types": ["recruitment"]}'::jsonb, 8)
) AS v(key, title, conditions, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM public.risk_templates t WHERE t.org_id IS NULL AND t.key = v.key);

INSERT INTO public.risk_template_items (template_id, key, label, description, required, proof_kind, sort_order)
SELECT t.id, v.key, v.label, v.description, v.required, v.proof_kind, v.sort_order
FROM (VALUES
  ('base', 'emergency_plan', 'Emergency action plan', 'Emergency contacts, nearest hospital and evacuation route shared with officers.', true, 'note', 0),
  ('base', 'venue_confirmed', 'Venue confirmed', NULL, true, 'none', 1),
  ('base', 'food_water', 'Food and water available', NULL, true, 'none', 2),
  ('alcohol', 'third_party_vendor', 'Licensed third-party vendor contract', 'Signed contract with a licensed, insured bartending vendor.', true, 'file', 0),
  ('alcohol', 'sober_monitors', 'Sober monitors named', 'At least 2, plus one per 25 guests.', true, 'people', 1),
  ('alcohol', 'id_check', 'ID check and wristbands at the door', NULL, true, 'none', 2),
  ('alcohol', 'guest_list', 'Guest list closed before the event', NULL, true, 'file', 3),
  ('alcohol', 'transportation', 'Safe rides home arranged', NULL, true, 'note', 4),
  ('alcohol', 'policy_ack', 'Alcohol policy reviewed with attendees', NULL, true, 'none', 5),
  ('offsite', 'venue_contract', 'Venue contract', NULL, true, 'file', 0),
  ('offsite', 'venue_insurance', 'Venue certificate of insurance', NULL, true, 'file', 1),
  ('offsite', 'transport_plan', 'Transportation to and from the venue', NULL, true, 'note', 2),
  ('large', 'security_staff', 'Security staff or door team', NULL, true, 'people', 0),
  ('large', 'capacity_check', 'Venue capacity checked against guest count', NULL, true, 'none', 1),
  ('large', 'campus_notice', 'Campus or police notified', NULL, false, 'note', 2),
  ('social', 'guest_ratio', 'Guest-to-member ratio within policy', NULL, true, 'none', 0),
  ('social', 'theme_review', 'Theme and attire reviewed', 'No themes that stereotype or demean any group.', true, 'none', 1),
  ('philanthropy', 'beneficiary_confirmed', 'Beneficiary confirmed in writing', NULL, true, 'note', 0),
  ('philanthropy', 'cash_handling', 'Two people handle and count cash', NULL, true, 'people', 1),
  ('tailgate', 'lot_rules', 'Parking lot rules reviewed', NULL, true, 'none', 0),
  ('tailgate', 'grill_safety', 'Grill and fire safety plan', NULL, false, 'none', 1),
  ('travel', 'travel_waivers', 'Travel waivers signed', NULL, true, 'file', 0),
  ('travel', 'drivers_approved', 'Drivers named and approved', NULL, true, 'people', 1),
  ('travel', 'itinerary_shared', 'Itinerary shared with advisor', NULL, true, 'note', 2),
  ('recruitment', 'dry_event', 'Event is alcohol-free', NULL, true, 'none', 0),
  ('recruitment', 'council_rules', 'Council recruitment rules reviewed', NULL, true, 'none', 1)
) AS v(template_key, key, label, description, required, proof_kind, sort_order)
JOIN public.risk_templates t ON t.org_id IS NULL AND t.key = v.template_key
ON CONFLICT (template_id, key) DO NOTHING;

-- ── Blockers: template model (items + proof + approvals) or legacy ──
CREATE OR REPLACE FUNCTION public.risk_item_blockers(p_checklist_id uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT coalesce(array_agg(b ORDER BY s), '{}') FROM (
    SELECT i.sort_order AS s,
      CASE
        WHEN i.proof_kind = 'file' AND nullif(btrim(coalesce(i.proof_url, '')), '') IS NULL THEN i.label || ' (upload proof)'
        WHEN i.proof_kind = 'note' AND nullif(btrim(coalesce(i.proof_note, '')), '') IS NULL THEN i.label || ' (add details)'
        WHEN i.proof_kind = 'people' AND coalesce(array_length(i.people, 1), 0) < greatest(1, i.min_people)
          THEN i.label || ' (name ' || greatest(1, i.min_people) || ')'
        WHEN NOT i.done THEN i.label
      END AS b
    FROM public.risk_checklist_items i
    WHERE i.checklist_id = p_checklist_id AND i.required
  ) x WHERE b IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.risk_approvals_needed(p_checklist_id uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT CASE WHEN coalesce(rc.tier, 'low') = 'low' THEN ARRAY['risk_manager']
    WHEN EXISTS (SELECT 1 FROM public.org_members om WHERE om.org_id = rc.org_id AND om.role::text = 'advisor'
                 AND om.status::text NOT IN ('removed', 'pending_invite')) THEN ARRAY['president', 'advisor']
    ELSE ARRAY['president'] END
  FROM public.risk_checklists rc WHERE rc.id = p_checklist_id;
$$;

CREATE OR REPLACE FUNCTION public.risk_checklist_blockers(p public.risk_checklists)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_alcohol boolean := coalesce((p.metadata -> 'context' ->> 'alcohol')::boolean, false);
  v_monitors int := 0;
  v_out text[] := '{}';
  v_role text;
BEGIN
  IF coalesce(p.template_model, false) THEN
    v_out := public.risk_item_blockers(p.id);
    FOREACH v_role IN ARRAY coalesce(public.risk_approvals_needed(p.id), '{}') LOOP
      IF NOT EXISTS (SELECT 1 FROM public.risk_approvals a WHERE a.checklist_id = p.id AND a.approval_role = v_role) THEN
        v_out := array_append(v_out, CASE v_role WHEN 'risk_manager' THEN 'Risk Chair approval'
          WHEN 'president' THEN 'President approval' ELSE 'Advisor approval' END);
      END IF;
    END LOOP;
    RETURN v_out;
  END IF;

  -- Legacy boolean checklist (same rule as migration 075).
  IF p.event_id IS NOT NULL THEN
    SELECT v_alcohol OR coalesce(e.alcohol, false) INTO v_alcohol FROM public.events e WHERE e.id = p.event_id;
    v_alcohol := coalesce(v_alcohol, false);
  END IF;
  IF NOT coalesce(p.guest_ratio_checked, false) THEN v_out := array_append(v_out, 'Guest ratio within limits'); END IF;
  IF NOT coalesce(p.security_plan, false) THEN v_out := array_append(v_out, 'Security/door plan confirmed'); END IF;
  IF NOT coalesce(p.emergency_plan, false) THEN v_out := array_append(v_out, 'Emergency action plan ready'); END IF;
  IF NOT coalesce(p.food_water_plan, false) THEN v_out := array_append(v_out, 'Food and water available'); END IF;
  IF v_alcohol THEN
    IF NOT coalesce(p.alcohol_policy, false) THEN v_out := array_append(v_out, 'Alcohol policy checklist completed'); END IF;
    IF NOT coalesce(p.transportation_plan, false) THEN v_out := array_append(v_out, 'Transportation plan in place'); END IF;
    IF NOT coalesce(p.sober_monitors_assigned, false) THEN v_out := array_append(v_out, 'Sober monitors assigned'); END IF;
    IF jsonb_typeof(p.metadata -> 'monitorIds') = 'array' THEN v_monitors := v_monitors + jsonb_array_length(p.metadata -> 'monitorIds'); END IF;
    IF jsonb_typeof(p.metadata -> 'sober_monitor_ids') = 'array' THEN v_monitors := v_monitors + jsonb_array_length(p.metadata -> 'sober_monitor_ids'); END IF;
    IF v_monitors < 1 THEN v_out := array_append(v_out, 'At least one named sober monitor'); END IF;
  END IF;
  RETURN v_out;
END;
$$;

-- An approval can only be recorded once every required item is done with proof.
CREATE OR REPLACE FUNCTION public.trg_risk_approvals_check()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_blockers text[];
BEGIN
  v_blockers := public.risk_item_blockers(NEW.checklist_id);
  IF array_length(v_blockers, 1) > 0 THEN
    RAISE EXCEPTION 'Can''t approve yet. Still needed: %.', array_to_string(v_blockers, ', ') USING ERRCODE = 'P0001';
  END IF;
  IF NOT (NEW.approval_role = ANY (coalesce(public.risk_approvals_needed(NEW.checklist_id), '{}'))) THEN
    RAISE EXCEPTION 'This checklist does not need % approval.', replace(NEW.approval_role, '_', ' ') USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS risk_approvals_check ON public.risk_approvals;
CREATE TRIGGER risk_approvals_check BEFORE INSERT ON public.risk_approvals
  FOR EACH ROW EXECUTE FUNCTION public.trg_risk_approvals_check();

-- When the last approval lands, the checklist (and its event) become approved.
CREATE OR REPLACE FUNCTION public.trg_risk_approvals_finalize()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_rc public.risk_checklists;
BEGIN
  SELECT * INTO v_rc FROM public.risk_checklists WHERE id = NEW.checklist_id;
  IF v_rc.id IS NULL OR v_rc.approved THEN RETURN NEW; END IF;
  IF coalesce(array_length(public.risk_checklist_blockers(v_rc), 1), 0) = 0 THEN
    UPDATE public.risk_checklists SET approved = true, approved_by = NEW.approved_by WHERE id = v_rc.id;
    IF v_rc.event_id IS NOT NULL THEN
      UPDATE public.events SET risk_approved = true, risk_approved_by = NEW.approved_by WHERE id = v_rc.event_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS risk_approvals_finalize ON public.risk_approvals;
CREATE TRIGGER risk_approvals_finalize AFTER INSERT ON public.risk_approvals
  FOR EACH ROW EXECUTE FUNCTION public.trg_risk_approvals_finalize();

-- Withdrawing an approval, or un-checking an item, un-approves the checklist.
CREATE OR REPLACE FUNCTION public.trg_risk_reopen()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid := coalesce(OLD.checklist_id, NEW.checklist_id);
  v_rc public.risk_checklists;
BEGIN
  SELECT * INTO v_rc FROM public.risk_checklists WHERE id = v_id;
  IF v_rc.id IS NOT NULL AND v_rc.approved AND v_rc.template_model
     AND coalesce(array_length(public.risk_checklist_blockers(v_rc), 1), 0) > 0 THEN
    UPDATE public.risk_checklists SET approved = false WHERE id = v_id;
    IF v_rc.event_id IS NOT NULL THEN
      UPDATE public.events SET risk_approved = false WHERE id = v_rc.event_id;
    END IF;
  END IF;
  RETURN coalesce(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS risk_approvals_reopen ON public.risk_approvals;
CREATE TRIGGER risk_approvals_reopen AFTER DELETE ON public.risk_approvals
  FOR EACH ROW EXECUTE FUNCTION public.trg_risk_reopen();
DROP TRIGGER IF EXISTS risk_checklist_items_reopen ON public.risk_checklist_items;
CREATE TRIGGER risk_checklist_items_reopen AFTER UPDATE ON public.risk_checklist_items
  FOR EACH ROW EXECUTE FUNCTION public.trg_risk_reopen();

REVOKE ALL ON FUNCTION public.trg_risk_approvals_check() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_risk_approvals_finalize() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_risk_reopen() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.risk_item_blockers(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.risk_approvals_needed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.risk_item_blockers(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.risk_approvals_needed(uuid) TO authenticated, service_role;

-- ── Backfill: existing boolean checklists become items ───────
-- Same items and the same "required" rule as before, no new proof demands,
-- so nothing already filled in is lost. Approved checklists stay approved.
WITH rc AS (
  SELECT c.*,
    (coalesce((c.metadata -> 'context' ->> 'alcohol')::boolean, false) OR coalesce(e.alcohol, false)) AS is_alcohol,
    coalesce(nullif(c.metadata ->> 'expected_attendees', '')::int, e.expected_attendance, 0) AS attendance,
    coalesce(e.off_campus, false) AS off_campus
  FROM public.risk_checklists c
  LEFT JOIN public.events e ON e.id = c.event_id
  WHERE NOT c.template_model
)
INSERT INTO public.risk_checklist_items
  (org_id, checklist_id, section, section_title, key, label, required, proof_kind, min_people, done, people, sort_order)
SELECT rc.org_id, rc.id, 'legacy', 'Checklist', v.key, v.label,
  CASE WHEN v.alcohol_only THEN rc.is_alcohol ELSE v.required END,
  CASE WHEN v.key = 'sober_monitors_assigned' AND rc.is_alcohol THEN 'people' ELSE 'none' END,
  CASE WHEN v.key = 'sober_monitors_assigned' AND rc.is_alcohol THEN 1 ELSE 0 END,
  CASE v.key
    WHEN 'alcohol_policy' THEN coalesce(rc.alcohol_policy, false)
    WHEN 'sober_monitors_assigned' THEN coalesce(rc.sober_monitors_assigned, false)
    WHEN 'guest_ratio_checked' THEN coalesce(rc.guest_ratio_checked, false)
    WHEN 'venue_contract_uploaded' THEN coalesce(rc.venue_contract_uploaded, false)
    WHEN 'transportation_plan' THEN coalesce(rc.transportation_plan, false)
    WHEN 'security_plan' THEN coalesce(rc.security_plan, false)
    WHEN 'emergency_plan' THEN coalesce(rc.emergency_plan, false)
    WHEN 'food_water_plan' THEN coalesce(rc.food_water_plan, false)
  END,
  CASE WHEN v.key = 'sober_monitors_assigned' AND jsonb_typeof(rc.metadata -> 'monitorIds') = 'array'
    THEN ARRAY(SELECT jsonb_array_elements_text(rc.metadata -> 'monitorIds')) ELSE '{}'::text[] END,
  v.sort_order
FROM rc
CROSS JOIN (VALUES
  ('guest_ratio_checked', 'Guest ratio within limits', true, false, 0),
  ('security_plan', 'Security/door plan confirmed', true, false, 1),
  ('emergency_plan', 'Emergency action plan ready', true, false, 2),
  ('food_water_plan', 'Food and water available', true, false, 3),
  ('alcohol_policy', 'Alcohol policy checklist completed', true, true, 4),
  ('transportation_plan', 'Transportation plan in place', true, true, 5),
  ('sober_monitors_assigned', 'Sober monitors assigned', true, true, 6),
  ('venue_contract_uploaded', 'Venue contract uploaded', false, false, 7)
) AS v(key, label, required, alcohol_only, sort_order)
ON CONFLICT (checklist_id, key) DO NOTHING;

UPDATE public.risk_checklists c
SET template_model = true,
    tier = CASE
      WHEN coalesce((c.metadata -> 'context' ->> 'alcohol')::boolean, false)
        OR coalesce((SELECT e.alcohol OR e.off_campus OR coalesce(e.expected_attendance, 0) > 100 FROM public.events e WHERE e.id = c.event_id), false)
        OR coalesce(nullif(c.metadata ->> 'expected_attendees', '')::int, 0) > 100
      THEN 'high' ELSE 'low' END
WHERE NOT c.template_model;

COMMENT ON TABLE public.risk_checklist_items IS
  'One row per checklist item, created from risk templates (lib/risk-model.ts). Approval needs every required item done with its proof.';
COMMENT ON TABLE public.risk_approvals IS
  'Sign-offs per checklist. Low tier: Risk Chair. High tier: President, plus Advisor when the chapter has one.';
