-- Agent 05, fix 1: the alert badge listens for changes on `notifications`,
-- but only the chat tables were published for live updates, so new alerts
-- appeared only after a reload.
--
-- Publishing the table is enough: live updates go through row-level security,
-- and the only rule on `notifications` ("notifications_own") limits every
-- read to the person the alert is for. The badge also filters on its own id.
--
-- Safe to run twice.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $$;
