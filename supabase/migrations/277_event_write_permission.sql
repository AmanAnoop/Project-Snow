-- 277: adding and deleting events needs manage_events.
--
-- The screens already ask for it (/api/events). A person has it through their
-- role or a seat.
--
-- Changing an event also needs it, with one exception kept on purpose: when a
-- risk checklist is approved, /api/risk/checklists marks the event approved as
-- the person approving. Some of them (advisor, standards chair, safety officer)
-- don't have manage_events, so officers keep the update rule until that step
-- moves into the database. Who reads events is unchanged. Safe to run twice.
DO $$
DECLARE
  pol record;
BEGIN
  -- Migration 084 may have split or merged the earlier policy.
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'events' AND permissive = 'PERMISSIVE'
      AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL') AND policyname <> 'events_seat_access'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.events', pol.policyname);
  END LOOP;
END;
$$;
CREATE POLICY events_officer_update ON public.events FOR UPDATE TO authenticated
  USING (public.is_org_officer(org_id)) WITH CHECK (public.is_org_officer(org_id));
