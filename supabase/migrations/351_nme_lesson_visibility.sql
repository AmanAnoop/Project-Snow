-- 351: officers can hide a new member lesson and reorder them. Safe to run twice.
ALTER TABLE public.nme_modules ADD COLUMN IF NOT EXISTS is_hidden boolean NOT NULL DEFAULT false;
ALTER TABLE public.nme_modules ADD COLUMN IF NOT EXISTS required_when_shown boolean;

-- A hidden lesson is not required, so no total, report or certificate waits for
-- it. Whether it was required comes back when it is shown again.
CREATE OR REPLACE FUNCTION public.nme_hidden_not_required()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.is_hidden THEN
    IF TG_OP = 'INSERT' OR NOT OLD.is_hidden THEN
      NEW.required_when_shown := NEW.is_required;
    END IF;
    NEW.is_required := false;
  ELSIF TG_OP = 'UPDATE' AND OLD.is_hidden THEN
    NEW.is_required := coalesce(NEW.required_when_shown, NEW.is_required);
    NEW.required_when_shown := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.nme_hidden_not_required() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_nme_hidden_not_required ON public.nme_modules;
CREATE TRIGGER trg_nme_hidden_not_required BEFORE INSERT OR UPDATE ON public.nme_modules
  FOR EACH ROW EXECUTE FUNCTION public.nme_hidden_not_required();

-- A requirement written while a lesson is hidden is the officer's choice for when
-- it is shown. Fires only when is_required is written, and before the trigger
-- above (triggers run in name order).
CREATE OR REPLACE FUNCTION public.nme_hidden_requirement_choice()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.is_hidden THEN
    NEW.required_when_shown := NEW.is_required;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.nme_hidden_requirement_choice() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_nme_hidden_choice ON public.nme_modules;
CREATE TRIGGER trg_nme_hidden_choice BEFORE UPDATE OF is_required ON public.nme_modules
  FOR EACH ROW EXECUTE FUNCTION public.nme_hidden_requirement_choice();

-- Restrictive: it narrows who reads, whatever else allows it.
DROP POLICY IF EXISTS nme_modules_hidden ON public.nme_modules;
CREATE POLICY nme_modules_hidden ON public.nme_modules AS RESTRICTIVE FOR SELECT TO authenticated, anon
  USING (NOT is_hidden OR public.is_org_officer(org_id) OR public.has_permission(org_id, 'manage_nme'));

-- The new order in one step. Runs as the caller, so the table's rules decide.
CREATE OR REPLACE FUNCTION public.nme_reorder(p_org_id uuid, p_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_changed int;
BEGIN
  UPDATE public.nme_modules m SET order_index = o.position - 1
  FROM unnest(p_ids) WITH ORDINALITY AS o(id, position)
  WHERE m.id = o.id AND m.org_id = p_org_id;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> cardinality(p_ids) THEN
    RAISE EXCEPTION 'The lessons changed. Refresh and try again.' USING ERRCODE = 'P0001';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.nme_reorder(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nme_reorder(uuid, uuid[]) TO authenticated;
