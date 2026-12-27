-- 337: a member appeals a standards decision about themselves, and someone else reviews it.
--
--   standards_cases.decided_by   who recorded the decision. The database fills it in,
--                                with the panel and everyone else who took part
--   standards_appeals            one appeal for each case and person: their words,
--                                the day to answer by, the reviewer and the answer
--
-- A member files from "My obligations" and sees their own words, the status and
-- the answer, never the case. An officer who manages standards can file one for
-- a member who asked in person. Whoever recorded the decision, gave out what it
-- asks for, or met with the member as the panel can't review it, and nobody the
-- case names can either. That goes by who took part when it was decided, so a
-- later change to the panel changes nothing. While an appeal waits, the case stays "appealed".
-- Additive, safe to run twice.
ALTER TABLE public.standards_cases
  ADD COLUMN IF NOT EXISTS decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz,
  -- Who took part, as it was when they decided: accounts, and the panel's roster entries.
  ADD COLUMN IF NOT EXISTS decision_user_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS decision_member_ids uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_standards_cases_decided_by ON public.standards_cases(decided_by);

CREATE TABLE IF NOT EXISTS public.standards_appeals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  case_id uuid NOT NULL REFERENCES public.standards_cases(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.member_profiles(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  filed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  filed_at timestamptz NOT NULL DEFAULT now(),
  answer_by date NOT NULL,
  reviewer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewer_name text,
  decision text CHECK (decision IN ('upheld', 'changed', 'overturned')),
  answer text CHECK (char_length(answer) <= 5000),
  decided_at timestamptz,
  UNIQUE (case_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_standards_appeals_org ON public.standards_appeals(org_id);
CREATE INDEX IF NOT EXISTS idx_standards_appeals_member ON public.standards_appeals(member_id);
CREATE INDEX IF NOT EXISTS idx_standards_appeals_filed_by ON public.standards_appeals(filed_by);
CREATE INDEX IF NOT EXISTS idx_standards_appeals_reviewer ON public.standards_appeals(reviewer_id);
ALTER TABLE public.standards_appeals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.standards_appeals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.standards_appeals TO authenticated;
GRANT ALL ON public.standards_appeals TO service_role;
-- Officers who can read the case. The member reads theirs through my_standards_appeals().
DROP POLICY IF EXISTS standards_appeals_select ON public.standards_appeals;
CREATE POLICY standards_appeals_select ON public.standards_appeals FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.standards_cases c WHERE c.id = case_id));

-- ── Who made the decision ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.standards_cases_decided()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_was text := CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.decided_by := NULL; NEW.decided_at := NULL; NEW.decision_user_ids := '{}'; NEW.decision_member_ids := '{}';
  ELSIF pg_trigger_depth() = 1 THEN
    -- An account being deleted empties decided_by. Nobody else changes the record.
    IF NOT (NEW.decided_by IS NULL AND v_uid IS NULL) THEN NEW.decided_by := OLD.decided_by; END IF;
    NEW.decided_at := OLD.decided_at; NEW.decision_user_ids := OLD.decision_user_ids; NEW.decision_member_ids := OLD.decision_member_ids;
  END IF;
  IF v_was = 'appealed' AND NEW.status <> 'appealed'
     AND EXISTS (SELECT 1 FROM public.standards_appeals a WHERE a.case_id = NEW.id AND a.decision IS NULL) THEN
    RAISE EXCEPTION 'This case has an appeal waiting. Answer the appeal first.' USING ERRCODE = 'P0001';
  END IF;
  -- Answering an appeal, and closing a decided case, leave the first decision as it is.
  IF NEW.status IN ('resolved', 'closed') AND coalesce(v_was, 'open') IN ('open', 'hearing_scheduled') THEN
    NEW.decided_by := v_uid; NEW.decided_at := now();
    -- The panel before this save as well, in case the same save changes it.
    NEW.decision_member_ids := ARRAY(SELECT DISTINCT m FROM unnest(NEW.panel_member_ids || CASE WHEN TG_OP = 'UPDATE' THEN OLD.panel_member_ids ELSE '{}' END) AS m WHERE m IS NOT NULL);
    NEW.decision_user_ids := ARRAY(
      SELECT v_uid WHERE v_uid IS NOT NULL
      UNION SELECT p.user_id FROM public.member_profiles p WHERE p.id = ANY (NEW.decision_member_ids) AND p.user_id IS NOT NULL
      UNION SELECT o.created_by FROM public.sanction_obligations o WHERE o.case_id = NEW.id AND o.created_by IS NOT NULL);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.standards_cases_decided() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS standards_cases_decided ON public.standards_cases;
CREATE TRIGGER standards_cases_decided BEFORE INSERT OR UPDATE OF status, decided_by, decided_at, decision_user_ids, decision_member_ids ON public.standards_cases
  FOR EACH ROW EXECUTE FUNCTION public.standards_cases_decided();

-- What a decision asks for is part of it, also when it is given out later or taken off again.
CREATE OR REPLACE FUNCTION public.sanction_obligations_part_of_decision()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.standards_cases SET decision_user_ids = decision_user_ids || NEW.created_by
  WHERE id = NEW.case_id AND decided_at IS NOT NULL AND NOT NEW.created_by = ANY (decision_user_ids);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.sanction_obligations_part_of_decision() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sanction_obligations_part_of_decision ON public.sanction_obligations;
CREATE TRIGGER sanction_obligations_part_of_decision AFTER INSERT ON public.sanction_obligations
  FOR EACH ROW WHEN (NEW.created_by IS NOT NULL) EXECUTE FUNCTION public.sanction_obligations_part_of_decision();

-- Decided before this: who recorded it isn't known, but the panel and whoever gave out what it asks for are.
ALTER TABLE public.standards_cases DISABLE TRIGGER standards_cases_decided;
UPDATE public.standards_cases c SET decided_at = coalesce(c.resolved_at, c.updated_at, now()), decision_member_ids = coalesce(c.panel_member_ids, '{}'),
  decision_user_ids = ARRAY(
    SELECT p.user_id FROM public.member_profiles p WHERE p.id = ANY (c.panel_member_ids) AND p.user_id IS NOT NULL
    UNION SELECT o.created_by FROM public.sanction_obligations o WHERE o.case_id = c.id AND o.created_by IS NOT NULL)
WHERE c.status IN ('resolved', 'closed', 'appealed') AND c.decided_at IS NULL;
ALTER TABLE public.standards_cases ENABLE TRIGGER standards_cases_decided;

CREATE OR REPLACE FUNCTION public.took_part_in_standards_decision(p_case_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.standards_cases c WHERE c.id = p_case_id AND (c.decided_by = (SELECT auth.uid()) OR (SELECT auth.uid()) = ANY (c.decision_user_ids)
      OR EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.id = ANY (c.decision_member_ids) AND m.user_id = (SELECT auth.uid()))));
$$;
REVOKE ALL ON FUNCTION public.took_part_in_standards_decision(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.took_part_in_standards_decision(uuid) TO authenticated, service_role;

-- ── Filing ───────────────────────────────────────────────────
-- Decisions about me: what I may appeal, and the appeals I filed. No case details.
CREATE OR REPLACE FUNCTION public.my_standards_appeals(p_org_id uuid)
RETURNS TABLE (case_id uuid, decided_on date, body text, filed_at timestamptz, answer_by date, decision text, answer text, answered_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.id, coalesce(c.decided_at, c.resolved_at)::date, a.body, a.filed_at, a.answer_by, a.decision, a.answer, a.decided_at
  FROM public.standards_cases c
  JOIN public.member_profiles m ON m.id = c.respondent_id AND m.org_id = c.org_id AND m.user_id = (SELECT auth.uid())
  LEFT JOIN public.standards_appeals a ON a.case_id = c.id AND a.member_id = m.id
  WHERE c.org_id = p_org_id AND public.is_org_member(p_org_id) AND (a.id IS NOT NULL OR c.status IN ('resolved', 'closed'))
  ORDER BY coalesce(c.decided_at, c.resolved_at, c.created_at) DESC;
$$;

CREATE OR REPLACE FUNCTION public.file_standards_appeal(p_case_id uuid, p_body text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  c public.standards_cases;
  v_id uuid;
BEGIN
  SELECT * INTO c FROM public.standards_cases WHERE id = p_case_id FOR UPDATE;
  -- The same answer for a case that isn't there and one that isn't theirs.
  IF c.id IS NULL OR (SELECT auth.uid()) IS NULL OR c.respondent_id IS NULL
     OR NOT ((public.is_org_member(c.org_id) AND public.is_own_member_profile(c.respondent_id, c.org_id))
       OR (public.has_permission(c.org_id, 'manage_standards') AND NOT public.is_named_person(c.respondent_id, c.named_member_ids, c.named_user_ids))) THEN
    RAISE EXCEPTION 'We couldn''t find a decision you can appeal.' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.standards_appeals a WHERE a.case_id = c.id AND a.member_id = c.respondent_id) THEN
    RAISE EXCEPTION 'This decision was already appealed.' USING ERRCODE = 'P0001';
  END IF;
  IF c.status NOT IN ('resolved', 'closed') THEN
    RAISE EXCEPTION 'There is no decision to appeal yet.' USING ERRCODE = 'P0001';
  END IF;
  IF char_length(btrim(coalesce(p_body, ''))) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Say why you are appealing, in up to 5,000 characters.' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.standards_appeals (org_id, case_id, member_id, body, filed_by, answer_by)
  VALUES (c.org_id, c.id, c.respondent_id, btrim(p_body), (SELECT auth.uid()), current_date + 14) RETURNING id INTO v_id;
  UPDATE public.standards_cases SET status = 'appealed', appealed_at = now(), updated_at = now() WHERE id = c.id;
  RETURN v_id;
END;
$$;

-- ── Answering ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.answer_standards_appeal(p_appeal_id uuid, p_decision text, p_answer text)
RETURNS public.standards_appeals LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a public.standards_appeals;
  c public.standards_cases;
BEGIN
  SELECT * INTO a FROM public.standards_appeals WHERE id = p_appeal_id;
  SELECT * INTO c FROM public.standards_cases WHERE id = a.case_id FOR UPDATE;
  IF c.id IS NULL OR (SELECT auth.uid()) IS NULL OR NOT public.has_permission(c.org_id, 'manage_standards')
     OR public.is_named_person(c.respondent_id, c.named_member_ids, c.named_user_ids) THEN
    RAISE EXCEPTION 'We couldn''t find that appeal.' USING ERRCODE = 'P0002';
  END IF;
  IF public.took_part_in_standards_decision(c.id) THEN
    RAISE EXCEPTION 'You took part in this decision, so another officer has to review the appeal.' USING ERRCODE = '42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('upheld', 'changed', 'overturned') OR char_length(btrim(coalesce(p_answer, ''))) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Choose a decision and write an answer the member can read.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.standards_appeals SET decision = p_decision, answer = btrim(p_answer), decided_at = now(), reviewer_id = (SELECT auth.uid()),
    reviewer_name = (SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
  WHERE id = a.id AND decision IS NULL RETURNING * INTO a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This appeal was already answered.' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.standards_cases SET status = CASE p_decision WHEN 'overturned' THEN 'closed' ELSE 'resolved' END, updated_at = now() WHERE id = c.id;
  RETURN a;
END;
$$;
REVOKE ALL ON FUNCTION public.my_standards_appeals(uuid), public.file_standards_appeal(uuid, text), public.answer_standards_appeal(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_standards_appeals(uuid), public.file_standards_appeal(uuid, text), public.answer_standards_appeal(uuid, text, text) TO authenticated, service_role;
