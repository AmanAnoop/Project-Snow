-- 353: an alumni record is linked to the chapter member with the same email, when
-- the record is added and when the member joins later. Email only: a name alone
-- is not enough to say two records are one person. The link gives no one any
-- new access. Safe to run twice.

CREATE OR REPLACE FUNCTION public.alumni_link_on_add()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.member_id IS NULL AND coalesce(btrim(NEW.email), '') <> '' THEN
    SELECT min(m.id::text)::uuid INTO NEW.member_id
    FROM public.member_profiles m
    WHERE m.org_id = NEW.org_id AND lower(btrim(m.email)) = lower(btrim(NEW.email))
    HAVING count(*) = 1;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.alumni_link_on_add() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_alumni_link_on_add ON public.alumni_profiles;
CREATE TRIGGER trg_alumni_link_on_add BEFORE INSERT OR UPDATE OF email ON public.alumni_profiles
  FOR EACH ROW EXECUTE FUNCTION public.alumni_link_on_add();

CREATE OR REPLACE FUNCTION public.alumni_link_on_join()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF coalesce(btrim(NEW.email), '') <> '' THEN
    UPDATE public.alumni_profiles a SET member_id = NEW.id
    WHERE a.org_id = NEW.org_id AND a.member_id IS NULL AND lower(btrim(a.email)) = lower(btrim(NEW.email))
      -- Only when the chapter has one member with this email; two is no answer.
      AND (SELECT count(*) FROM public.member_profiles x WHERE x.org_id = NEW.org_id AND lower(btrim(x.email)) = lower(btrim(NEW.email))) = 1;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.alumni_link_on_join() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_alumni_link_on_join ON public.member_profiles;
CREATE TRIGGER trg_alumni_link_on_join AFTER INSERT OR UPDATE OF email ON public.member_profiles
  FOR EACH ROW EXECUTE FUNCTION public.alumni_link_on_join();

-- Records already here.
UPDATE public.alumni_profiles a SET member_id = m.id
FROM public.member_profiles m
WHERE a.member_id IS NULL AND m.org_id = a.org_id AND coalesce(btrim(a.email), '') <> ''
  AND lower(btrim(m.email)) = lower(btrim(a.email))
  AND (SELECT count(*) FROM public.member_profiles x WHERE x.org_id = a.org_id AND lower(btrim(x.email)) = lower(btrim(a.email))) = 1;
