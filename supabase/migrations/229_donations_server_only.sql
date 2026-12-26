-- 229: donations are recorded by the server.
--
-- Two server routes write donations: card gifts through record_card_donation()
-- (migration 225), and cash or checks after the route checks the officer's
-- role. Both use the service role, so signed-in and signed-out people need no
-- write access to this table. Reading is unchanged. Safe to run twice.

DO $$
DECLARE
  pol record;
BEGIN
  -- Migrations 077 and 084 may have renamed or merged the write policies.
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'donations'
      AND permissive = 'PERMISSIVE' AND cmd IN ('INSERT', 'UPDATE', 'DELETE')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.donations', pol.policyname);
  END LOOP;
END;
$$;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.donations FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.donations IS
  'Written only by the server: record_card_donation() for card gifts, /api/philanthropy/donate for cash and checks.';
