-- 098: a roster entry's account link is set by the server only.
--
-- "My charges" (096, 097) means charges on the roster entry linked to my
-- account. 063 let any officer change that link, so a PR chair could point
-- another member's entry at themselves and read their charges and parent
-- link. The link is set when someone joins, on the server; no page changes it
-- from a person's own session, so nobody signed in may.
-- Additive and safe to run twice.

CREATE OR REPLACE FUNCTION public.protect_roster_account_link()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.is_end_user_session() AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'The account linked to a roster entry can''t be changed here.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.protect_roster_account_link() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_roster_account_link ON public.member_profiles;
CREATE TRIGGER trg_protect_roster_account_link
  BEFORE UPDATE ON public.member_profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_roster_account_link();
