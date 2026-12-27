-- Messages between two chapters: stored once, under the sender's chapter, and
-- read by the event officers of both. Sending to another chapter takes that
-- job too, and the message goes only into those two chapters' thread. A
-- message with no other chapter named is as before. Safe to run again.

DROP POLICY IF EXISTS messages_interchapter_officers ON public.messages;
CREATE POLICY messages_interchapter_officers ON public.messages FOR SELECT TO authenticated
  USING (audience = 'interchapter' AND recipient_org_id IS NOT NULL
    AND (public.has_permission(org_id, 'manage_events') OR public.has_permission(recipient_org_id, 'manage_events')));

DROP POLICY IF EXISTS messages_to_another_chapter ON public.messages;
CREATE POLICY messages_to_another_chapter ON public.messages AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (recipient_org_id IS NULL OR (
    audience = 'interchapter'
    AND recipient_org_id <> org_id
    AND thread_id = 'interchapter:' || least(org_id::text COLLATE "C", recipient_org_id::text COLLATE "C")
      || ':' || greatest(org_id::text COLLATE "C", recipient_org_id::text COLLATE "C")
    AND public.has_permission(org_id, 'manage_events')
  ));
