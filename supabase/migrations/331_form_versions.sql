-- 331: a signed form keeps saying what the person signed.
--
-- form_versions holds each version of a form's words and questions, and every
-- answer points at the version it was given to. Changing the title,
-- description, type or questions of a form someone has answered makes a new
-- version. Before anyone answers, it changes in place. Due dates and other
-- settings never make a version.
--
-- forms.revision is new after every edit to the words or questions, also
-- before anyone has answered. The screen sends back the one it showed, and an
-- answer to any other is refused, so an answer always belongs to the words on
-- the person's screen.
--
-- request_new_signatures() is for when an officer wants the new version signed
-- too: earlier answers are kept, but no longer count as signed.
--
-- Answers given before this migration point at the form as it is now. What a
-- form said before earlier edits was never kept. Additive, safe to run twice.
ALTER TABLE public.forms ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.forms ADD COLUMN IF NOT EXISTS revision uuid NOT NULL DEFAULT gen_random_uuid();
COMMENT ON COLUMN public.forms.revision IS 'New after every edit to the title, description, type or questions. An answer carries the one its screen showed.';
ALTER TABLE public.form_responses
  ADD COLUMN IF NOT EXISTS form_revision uuid,
  ADD COLUMN IF NOT EXISTS form_version integer,
  ADD COLUMN IF NOT EXISTS superseded_at timestamptz;
COMMENT ON COLUMN public.form_responses.superseded_at IS 'Set when a new signature was asked for. The answer stays, but the person has to sign again.';

CREATE TABLE IF NOT EXISTS public.form_versions (
  form_id uuid NOT NULL REFERENCES public.forms(id) ON DELETE CASCADE,
  version integer NOT NULL,
  title text NOT NULL,
  description text,
  type text NOT NULL,
  fields jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (form_id, version)
);
CREATE INDEX IF NOT EXISTS idx_form_versions_created_by ON public.form_versions(created_by);
ALTER TABLE public.form_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.form_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.form_versions TO authenticated, service_role;
-- Whoever reads the form reads its versions. Only the triggers below write them.
DROP POLICY IF EXISTS form_versions_select ON public.form_versions;
CREATE POLICY form_versions_select ON public.form_versions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.forms f WHERE f.id = form_versions.form_id));

INSERT INTO public.form_versions (form_id, version, title, description, type, fields, created_at)
SELECT f.id, f.version, f.title, f.description, f.type, f.fields, coalesce(f.created_at, now()) FROM public.forms f
ON CONFLICT DO NOTHING;
UPDATE public.form_responses r SET form_version = f.version FROM public.forms f WHERE f.id = r.form_id AND r.form_version IS NULL;

CREATE OR REPLACE FUNCTION public.forms_keep_versions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.form_versions (form_id, version, title, description, type, fields, created_by)
    VALUES (NEW.id, NEW.version, NEW.title, NEW.description, NEW.type, NEW.fields, (SELECT auth.uid()));
    RETURN NULL;
  END IF;
  -- Both are only ever changed here.
  NEW.version := OLD.version;
  NEW.revision := OLD.revision;
  IF (NEW.title, NEW.description, NEW.type, NEW.fields) IS NOT DISTINCT FROM (OLD.title, OLD.description, OLD.type, OLD.fields) THEN RETURN NEW; END IF;
  NEW.revision := gen_random_uuid();
  IF EXISTS (SELECT 1 FROM public.form_responses r WHERE r.form_id = OLD.id AND r.form_version = OLD.version) THEN
    NEW.version := OLD.version + 1;
  END IF;
  INSERT INTO public.form_versions AS v (form_id, version, title, description, type, fields, created_by)
  VALUES (NEW.id, NEW.version, NEW.title, NEW.description, NEW.type, NEW.fields, (SELECT auth.uid()))
  ON CONFLICT (form_id, version) DO UPDATE SET title = excluded.title, description = excluded.description, type = excluded.type, fields = excluded.fields;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION public.forms_first_version()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.version := 1;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS forms_first_version ON public.forms;
CREATE TRIGGER forms_first_version BEFORE INSERT ON public.forms FOR EACH ROW EXECUTE FUNCTION public.forms_first_version();
DROP TRIGGER IF EXISTS forms_save_first_version ON public.forms;
CREATE TRIGGER forms_save_first_version AFTER INSERT ON public.forms FOR EACH ROW EXECUTE FUNCTION public.forms_keep_versions();
DROP TRIGGER IF EXISTS forms_keep_versions ON public.forms;
CREATE TRIGGER forms_keep_versions BEFORE UPDATE ON public.forms FOR EACH ROW EXECUTE FUNCTION public.forms_keep_versions();

CREATE OR REPLACE FUNCTION public.form_responses_keep_version()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_version integer;
  v_revision uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.form_id := OLD.form_id;
    NEW.form_revision := OLD.form_revision;
    NEW.form_version := OLD.form_version;
    RETURN NEW;
  END IF;
  -- Held until this answer is saved, so an edit at the same moment sees it and makes a new version.
  SELECT f.version, f.revision INTO v_version, v_revision FROM public.forms f WHERE f.id = NEW.form_id FOR SHARE;
  IF (NEW.form_revision IS NOT NULL AND NEW.form_revision IS DISTINCT FROM v_revision)
     OR (NEW.form_version IS NOT NULL AND NEW.form_version IS DISTINCT FROM v_version) THEN
    RAISE EXCEPTION 'This form changed while you were filling it in. Reload the page to see what is new, then sign it.' USING ERRCODE = 'PT409';
  END IF;
  NEW.form_version := v_version;
  NEW.form_revision := v_revision;
  NEW.superseded_at := NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS form_responses_keep_version ON public.form_responses;
CREATE TRIGGER form_responses_keep_version BEFORE INSERT OR UPDATE ON public.form_responses
  FOR EACH ROW EXECUTE FUNCTION public.form_responses_keep_version();

-- Asks everyone who answered an earlier version to sign the current one.
-- Returns how many people. Server only: the route checks who may manage the form.
CREATE OR REPLACE FUNCTION public.request_new_signatures(p_form_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  f public.forms;
  v_members uuid[];
BEGIN
  SELECT * INTO f FROM public.forms WHERE id = p_form_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  WITH asked AS (
    UPDATE public.form_responses r SET superseded_at = now()
    WHERE r.form_id = f.id AND r.superseded_at IS NULL AND r.member_id IS NOT NULL AND r.form_version < f.version
    RETURNING r.member_id)
  SELECT coalesce(array_agg(DISTINCT member_id), '{}') INTO v_members FROM asked;
  -- Someone who already signed the current version has nothing left to do.
  SELECT coalesce(array_agg(m), '{}') INTO v_members FROM unnest(v_members) AS m
  WHERE NOT EXISTS (SELECT 1 FROM public.form_responses r WHERE r.form_id = f.id AND r.member_id = m AND r.superseded_at IS NULL);

  UPDATE public.member_profiles SET forms_completed = greatest(coalesce(forms_completed, 0) - 1, 0) WHERE id = ANY (v_members);
  -- A team waiver signed through this form is missing again until then.
  UPDATE public.sports_waivers SET status = 'missing' WHERE org_id = f.org_id AND waiver_type = f.type AND member_id = ANY (v_members) AND document_url = '/forms/' || f.id || '/fill';
  RETURN cardinality(v_members);
END;
$$;
REVOKE ALL ON FUNCTION public.forms_keep_versions(), public.forms_first_version(), public.form_responses_keep_version(), public.request_new_signatures(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_new_signatures(uuid) TO service_role;

-- The rule from 088: a trip waiver counts only while its signature does.
CREATE OR REPLACE FUNCTION public.greek_trip_rsvps_confirm_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_waiver uuid;
  v_uid uuid := (SELECT auth.uid());
BEGIN
  -- Only people who are going stay confirmed.
  IF NEW.status IS DISTINCT FROM 'attending' THEN
    NEW.confirmed_at := NULL;
    NEW.confirmed_by := NULL;
    RETURN NEW;
  END IF;

  IF NEW.confirmed_at IS NULL THEN
    NEW.confirmed_by := NULL;
    RETURN NEW;
  END IF;

  -- Already confirmed and unchanged: nothing to check.
  IF TG_OP = 'UPDATE' AND OLD.confirmed_at IS NOT NULL
     AND OLD.confirmed_at = NEW.confirmed_at
     AND OLD.member_id = NEW.member_id THEN
    NEW.confirmed_by := OLD.confirmed_by;
    RETURN NEW;
  END IF;

  SELECT t.org_id, t.waiver_form_id INTO v_org, v_waiver
  FROM public.greek_travel_trips t WHERE t.id = NEW.trip_id;

  -- End-user sessions: officers only. Service role (no auth.uid()) is trusted.
  IF v_uid IS NOT NULL THEN
    IF NOT public.is_org_officer(v_org) THEN
      RAISE EXCEPTION 'Only officers can confirm trip attendees' USING ERRCODE = '42501';
    END IF;
    NEW.confirmed_by := v_uid;
  END IF;

  IF v_waiver IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.form_responses r
    WHERE r.form_id = v_waiver AND r.member_id = NEW.member_id AND r.superseded_at IS NULL
  ) THEN
    RAISE EXCEPTION 'This member has not signed the trip waiver yet' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.greek_trip_rsvps_confirm_guard() FROM PUBLIC, anon, authenticated;
