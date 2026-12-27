-- On a match, each person may only unmatch for themselves, and that is not
-- undone. The database's own steps (a block ending a match) set both.
-- Safe to run again.

CREATE OR REPLACE FUNCTION public.protect_greekmatch_match()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_a_id IS DISTINCT FROM OLD.user_a_id
     OR NEW.user_b_id IS DISTINCT FROM OLD.user_b_id
     OR NEW.matched_at IS DISTINCT FROM OLD.matched_at THEN
    RAISE EXCEPTION 'The people on a match cannot be changed' USING ERRCODE = '42501';
  END IF;
  -- A depth of 1 is a person's own update; deeper is another trigger's.
  IF pg_trigger_depth() = 1 AND public.is_end_user_session() AND (
       (NEW.user_a_unmatched IS DISTINCT FROM OLD.user_a_unmatched
         AND (OLD.user_a_id = (SELECT auth.uid()) AND NEW.user_a_unmatched IS TRUE) IS NOT TRUE)
    OR (NEW.user_b_unmatched IS DISTINCT FROM OLD.user_b_unmatched
         AND (OLD.user_b_id = (SELECT auth.uid()) AND NEW.user_b_unmatched IS TRUE) IS NOT TRUE)
  ) THEN
    RAISE EXCEPTION 'You can only unmatch for yourself' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
