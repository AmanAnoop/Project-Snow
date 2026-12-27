-- 335: a recruit is texted only after they agreed, and the record says when and how.
--
--   consent_timestamp          when they agreed
--   consent_source             how: the interest form, or what an officer picked
--   consent_recorded_by(_name) the officer who wrote it down; empty for the form
--
-- The database fills in when and who. Consent without how, or without a phone
-- number, isn't consent, whatever adds the recruit: a form, an import or a
-- direct request. It belongs to the number they gave, so a new number needs a
-- new answer. may_text_recruit() is asked before every text the app sends.
-- Additive, safe to run twice.
ALTER TABLE public.pnm_leads
  ADD COLUMN IF NOT EXISTS consent_recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS consent_recorded_by_name text;
CREATE INDEX IF NOT EXISTS idx_pnm_leads_consent_recorded_by ON public.pnm_leads(consent_recorded_by);

-- The last ten digits, so "+1 (555) 010-0000" is "555-010-0000". Null when it is too short to be a number.
CREATE OR REPLACE FUNCTION public.phone_digits(p_phone text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN length(d) >= 7 THEN right(d, 10) END FROM (SELECT regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') AS d) t;
$$;
REVOKE ALL ON FUNCTION public.phone_digits(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.phone_digits(text) TO authenticated, service_role;
CREATE INDEX IF NOT EXISTS idx_pnm_leads_phone_digits ON public.pnm_leads (org_id, public.phone_digits(phone));

CREATE OR REPLACE FUNCTION public.pnm_leads_text_consent()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_had boolean := TG_OP = 'UPDATE' AND coalesce(OLD.communication_consent, false);
BEGIN
  IF v_had AND coalesce(NEW.communication_consent, false) AND NEW.consent_source IS NOT DISTINCT FROM OLD.consent_source THEN
    IF public.phone_digits(NEW.phone) IS NOT DISTINCT FROM public.phone_digits(OLD.phone) THEN
      -- The same answer as before: its record stays as it was written.
      NEW.consent_timestamp := OLD.consent_timestamp;
      -- Except when an account is deleted, which empties this one.
      IF NEW.consent_recorded_by IS NOT NULL THEN NEW.consent_recorded_by := OLD.consent_recorded_by; END IF;
      NEW.consent_recorded_by_name := OLD.consent_recorded_by_name;
      RETURN NEW;
    END IF;
    -- Another number. They agreed for the old one.
    NEW.communication_consent := false;
  END IF;

  IF NOT coalesce(NEW.communication_consent, false) OR btrim(coalesce(NEW.consent_source, '')) = '' OR public.phone_digits(NEW.phone) IS NULL THEN
    NEW.communication_consent := false;
    NEW.consent_timestamp := NULL; NEW.consent_source := NULL; NEW.consent_recorded_by := NULL; NEW.consent_recorded_by_name := NULL;
    RETURN NEW;
  END IF;

  NEW.consent_timestamp := now();
  NEW.consent_recorded_by := v_uid;
  NEW.consent_recorded_by_name := CASE WHEN v_uid IS NOT NULL THEN coalesce((SELECT nullif(btrim(p.full_name), '') FROM public.profiles p WHERE p.id = v_uid), 'An officer') END;
  -- Only the public form, which the server saves, can say it came from the form.
  IF v_uid IS NOT NULL AND NEW.consent_source = 'interest_form' THEN NEW.consent_source := 'manual_entry'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pnm_leads_text_consent() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS pnm_leads_text_consent ON public.pnm_leads;
CREATE TRIGGER pnm_leads_text_consent
  BEFORE INSERT OR UPDATE OF communication_consent, consent_timestamp, consent_source, consent_recorded_by, consent_recorded_by_name, phone ON public.pnm_leads
  FOR EACH ROW EXECUTE FUNCTION public.pnm_leads_text_consent();

-- False when the number is a recruit's in this chapter and there is no recorded
-- consent for it, or they asked for no more. A number on the roster follows the
-- rules for members instead.
CREATE OR REPLACE FUNCTION public.may_text_recruit(p_org_id uuid, p_phone text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH leads AS (
    SELECT coalesce(l.opted_out, false) AS stopped,
      coalesce(l.communication_consent, false) AND l.consent_timestamp IS NOT NULL AND btrim(coalesce(l.consent_source, '')) <> '' AS agreed
    FROM public.pnm_leads l WHERE l.org_id = p_org_id AND public.phone_digits(l.phone) = public.phone_digits(p_phone))
  SELECT NOT EXISTS (SELECT 1 FROM leads)
    OR EXISTS (SELECT 1 FROM public.member_profiles m WHERE m.org_id = p_org_id AND public.phone_digits(m.phone) = public.phone_digits(p_phone))
    OR (SELECT bool_or(agreed) AND NOT bool_or(stopped) FROM leads);
$$;
REVOKE ALL ON FUNCTION public.may_text_recruit(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.may_text_recruit(uuid, text) TO service_role;
