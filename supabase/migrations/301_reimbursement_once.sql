-- 301: a reimbursement request that is sent again is saved once (#294).
-- The app sends one key per request, the same on every try. The database keeps
-- one request per person, chapter and key, so a retry can't make a second one,
-- even when two tries arrive together. Requests without a key are unchanged.
-- Safe to run twice.
ALTER TABLE public.reimbursements ADD COLUMN IF NOT EXISTS client_key uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reimbursements_client_key
  ON public.reimbursements (org_id, submitted_by, client_key) WHERE client_key IS NOT NULL;

COMMENT ON COLUMN public.reimbursements.client_key IS
  'Made by the app once per request and sent on every try. Unique for the person and chapter, so a retry finds the first request.';

-- The key belongs to the request for good; changing it would let the same try be saved again.
CREATE OR REPLACE FUNCTION public.reimbursements_keep_client_key()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  NEW.client_key := OLD.client_key;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reimbursements_keep_client_key() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS reimbursements_keep_client_key ON public.reimbursements;
CREATE TRIGGER reimbursements_keep_client_key
  BEFORE UPDATE OF client_key ON public.reimbursements
  FOR EACH ROW EXECUTE FUNCTION public.reimbursements_keep_client_key();
