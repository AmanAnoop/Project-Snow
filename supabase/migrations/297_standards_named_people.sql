-- A standards case records the people it names, and other officers handle it.
--
-- Someone named in a case (the respondent, or anyone else recorded on it) does
-- not open, change or delete it as an officer, whatever their role or seats.
-- They still see their own obligations. Everyone else with standards access
-- works as before. Safe to run twice.

ALTER TABLE public.standards_cases
  ADD COLUMN IF NOT EXISTS named_member_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS named_user_ids uuid[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.standards_cases.named_member_ids IS
  'Roster entries named in the case besides the respondent.';
COMMENT ON COLUMN public.standards_cases.named_user_ids IS
  'Accounts of everyone named. Kept by the database: it stays right when a roster entry is removed.';

-- Works out the accounts. Someone leaves the list only when a case no longer
-- names them, not because their roster entry is gone.
CREATE OR REPLACE FUNCTION public.trg_standards_named_users()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  now_named uuid[] := array_append(coalesce(NEW.named_member_ids, '{}'), NEW.respondent_id);
  kept uuid[] := '{}';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT coalesce(array_agg(u.id), '{}') INTO kept
    FROM unnest(OLD.named_user_ids) AS u(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.member_profiles mp
      WHERE mp.user_id = u.id
        AND mp.id = ANY (array_append(OLD.named_member_ids, OLD.respondent_id))
        AND NOT coalesce(mp.id = ANY (now_named), false)
    );
  END IF;
  SELECT coalesce(array_agg(DISTINCT p.id), '{}') INTO NEW.named_user_ids
  FROM (
    SELECT mp.user_id AS id FROM public.member_profiles mp
    WHERE mp.id = ANY (now_named) AND mp.user_id IS NOT NULL
    UNION
    SELECT unnest(kept)
  ) AS p;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.trg_standards_named_users() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS standards_named_users ON public.standards_cases;
CREATE TRIGGER standards_named_users BEFORE INSERT OR UPDATE ON public.standards_cases
  FOR EACH ROW EXECUTE FUNCTION public.trg_standards_named_users();

-- Fill in existing cases (the trigger does the work).
UPDATE public.standards_cases SET named_member_ids = named_member_ids
WHERE respondent_id IS NOT NULL AND named_user_ids = '{}';

-- Both answer only about the person asking.
CREATE OR REPLACE FUNCTION public.is_named_person(p_respondent uuid, p_members uuid[], p_users uuid[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT auth.uid()) = ANY (p_users), false)
    OR EXISTS (
      SELECT 1 FROM public.member_profiles mp
      WHERE mp.user_id = (SELECT auth.uid())
        AND mp.id = ANY (array_append(p_members, p_respondent))
    );
$$;

CREATE OR REPLACE FUNCTION public.is_named_in_standards_case(p_case uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.standards_cases c
    WHERE c.id = p_case AND public.is_named_person(c.respondent_id, c.named_member_ids, c.named_user_ids)
  );
$$;

REVOKE ALL ON FUNCTION public.is_named_person(uuid, uuid[], uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_named_in_standards_case(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_named_person(uuid, uuid[], uuid[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_named_in_standards_case(uuid) TO authenticated, service_role;

-- Restrictive: applies on top of every role and seat policy, now and later.
DROP POLICY IF EXISTS standards_cases_not_named ON public.standards_cases;
CREATE POLICY standards_cases_not_named ON public.standards_cases AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.is_named_person(respondent_id, named_member_ids, named_user_ids))
  WITH CHECK (NOT public.is_named_person(respondent_id, named_member_ids, named_user_ids));

-- What the case asks for follows the case. A member still sees their own.
DROP POLICY IF EXISTS sanction_obligations_not_named_select ON public.sanction_obligations;
CREATE POLICY sanction_obligations_not_named_select ON public.sanction_obligations AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    NOT public.is_named_in_standards_case(case_id)
    OR public.is_own_member_profile(member_id, org_id)
  );
DROP POLICY IF EXISTS sanction_obligations_not_named_insert ON public.sanction_obligations;
CREATE POLICY sanction_obligations_not_named_insert ON public.sanction_obligations AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (NOT public.is_named_in_standards_case(case_id));
DROP POLICY IF EXISTS sanction_obligations_not_named_update ON public.sanction_obligations;
CREATE POLICY sanction_obligations_not_named_update ON public.sanction_obligations AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (NOT public.is_named_in_standards_case(case_id))
  WITH CHECK (NOT public.is_named_in_standards_case(case_id));
DROP POLICY IF EXISTS sanction_obligations_not_named_delete ON public.sanction_obligations;
CREATE POLICY sanction_obligations_not_named_delete ON public.sanction_obligations AS RESTRICTIVE FOR DELETE TO authenticated
  USING (NOT public.is_named_in_standards_case(case_id));
