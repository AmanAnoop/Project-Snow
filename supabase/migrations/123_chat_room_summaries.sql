-- Agent 05, fix 12: the chat list ran two queries per room (last message and
-- unread count). This returns both for every room the caller belongs to in
-- one call. It reads only rooms the caller is a member of, and skips hidden
-- messages, so it shows nothing the caller could not already read.
--
-- Safe to run twice.

CREATE INDEX IF NOT EXISTS idx_chat_messages_room_visible
  ON public.chat_messages (room_id, created_at DESC) WHERE hidden_at IS NULL;

CREATE OR REPLACE FUNCTION public.chat_room_summaries(p_org_id uuid)
RETURNS TABLE (
  room_id uuid,
  last_body text,
  last_sender_name text,
  last_created_at timestamptz,
  unread_count integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    m.room_id,
    last_msg.body,
    last_msg.sender_name,
    last_msg.created_at,
    COALESCE(unread.n, 0)::integer
  FROM public.chat_room_members m
  JOIN public.chat_rooms r ON r.id = m.room_id AND r.org_id = p_org_id
  LEFT JOIN LATERAL (
    SELECT c.body, c.sender_name, c.created_at
    FROM public.chat_messages c
    WHERE c.room_id = m.room_id AND c.hidden_at IS NULL
    ORDER BY c.created_at DESC
    LIMIT 1
  ) last_msg ON true
  LEFT JOIN LATERAL (
    SELECT count(*) AS n
    FROM public.chat_messages c
    WHERE c.room_id = m.room_id
      AND c.hidden_at IS NULL
      AND c.sender_id IS DISTINCT FROM m.user_id
      AND (m.last_read_at IS NULL OR c.created_at > m.last_read_at)
  ) unread ON true
  WHERE m.user_id = auth.uid()
    AND m.org_id = p_org_id
    AND public.is_org_member(p_org_id);
$$;

REVOKE ALL ON FUNCTION public.chat_room_summaries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_room_summaries(uuid) TO authenticated;
