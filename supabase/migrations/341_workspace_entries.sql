-- A shared workspace's tasks, guests, messages, budget lines, documents and
-- checklist items are each their own row, so two people editing at once lose
-- nothing. What the old columns hold is copied over once; the columns stay.
-- Safe to run again.

CREATE TABLE IF NOT EXISTS public.interchapter_workspace_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.interchapter_workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('task', 'guest', 'message', 'budget_line', 'document', 'risk')),
  -- The checklist item's name; empty for everything else.
  key text,
  data jsonb NOT NULL DEFAULT '{}',
  done boolean NOT NULL DEFAULT false,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (workspace_id, kind, key)
);
CREATE INDEX IF NOT EXISTS idx_workspace_entries_order ON public.interchapter_workspace_entries (workspace_id, created_at);

ALTER TABLE public.interchapter_workspace_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.interchapter_workspace_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.interchapter_workspace_entries TO authenticated;
-- Only the tick changes after a row is made.
GRANT UPDATE (done) ON public.interchapter_workspace_entries TO authenticated;
GRANT ALL ON public.interchapter_workspace_entries TO service_role;

-- Whoever can open the workspace (migration 233): the subquery runs under its rule.
DROP POLICY IF EXISTS workspace_entries_read ON public.interchapter_workspace_entries;
CREATE POLICY workspace_entries_read ON public.interchapter_workspace_entries FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.interchapter_workspaces w WHERE w.id = workspace_id));
DROP POLICY IF EXISTS workspace_entries_add ON public.interchapter_workspace_entries;
CREATE POLICY workspace_entries_add ON public.interchapter_workspace_entries FOR INSERT TO authenticated
  WITH CHECK (created_by = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.interchapter_workspaces w WHERE w.id = workspace_id));
DROP POLICY IF EXISTS workspace_entries_tick ON public.interchapter_workspace_entries;
CREATE POLICY workspace_entries_tick ON public.interchapter_workspace_entries FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.interchapter_workspaces w WHERE w.id = workspace_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.interchapter_workspaces w WHERE w.id = workspace_id));

-- Copy what is there. The id comes from where the item sat, so a second run adds nothing.
INSERT INTO public.interchapter_workspace_entries (id, workspace_id, kind, data, done, created_by, created_at)
SELECT md5(w.id::text || l.kind || i.n::text)::uuid, w.id, l.kind,
  CASE WHEN jsonb_typeof(i.item) = 'object' THEN i.item - 'id' - 'done' - 'created_at' ELSE jsonb_build_object('value', i.item) END,
  coalesce(i.item ->> 'done' = 'true', false), NULL,
  -- When it was written, if the item says; otherwise its place in the list.
  CASE WHEN i.item ->> 'created_at' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d' THEN (i.item ->> 'created_at')::timestamptz
    ELSE w.created_at + i.n * interval '1 millisecond' END
FROM public.interchapter_workspaces w
CROSS JOIN LATERAL (VALUES
  ('task', w.shared_tasks), ('guest', w.guest_list), ('message', w.chat_messages),
  ('budget_line', w.shared_budget -> 'line_items'), ('document', w.shared_documents)
) AS l(kind, list)
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(l.list) = 'array' THEN l.list ELSE '[]'::jsonb END)
  WITH ORDINALITY AS i(item, n)
ON CONFLICT DO NOTHING;

INSERT INTO public.interchapter_workspace_entries (workspace_id, kind, key, done, created_by)
SELECT w.id, 'risk', r.key, r.value = 'true'::jsonb, NULL
FROM public.interchapter_workspaces w
CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(w.risk_checklist) = 'object' THEN w.risk_checklist ELSE '{}'::jsonb END) AS r
ON CONFLICT DO NOTHING;

-- A chat message is in the workspace and in the two chapters' thread, or in
-- neither, so trying again never leaves two. Runs as the caller: the rules on
-- both tables decide who may.
CREATE OR REPLACE FUNCTION public.send_workspace_message(p_workspace_id uuid, p_sender_name text, p_message text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_title text;
  v_orgs uuid[];
  v_from uuid;
  v_to uuid;
BEGIN
  SELECT w.title, w.org_ids INTO v_title, v_orgs FROM public.interchapter_workspaces w WHERE w.id = p_workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'We couldn''t find that workspace.' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(btrim(p_message), '') = '' THEN
    RAISE EXCEPTION 'Write a message first.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.interchapter_workspace_entries (workspace_id, kind, data)
  VALUES (p_workspace_id, 'message', jsonb_build_object('sender', coalesce(p_sender_name, 'Officer'), 'body', p_message));

  IF cardinality(v_orgs) = 2 THEN
    -- From the chapter where the writer has the event job.
    v_from := CASE WHEN public.has_permission(v_orgs[1], 'manage_events') THEN v_orgs[1] ELSE v_orgs[2] END;
    v_to := CASE WHEN v_from = v_orgs[1] THEN v_orgs[2] ELSE v_orgs[1] END;
    INSERT INTO public.messages (org_id, sender_id, sender_name, thread_id, body, recipient_org_id, audience)
    VALUES (v_from, (SELECT auth.uid()), coalesce(p_sender_name, 'Officer'),
      'interchapter:' || least(v_from::text COLLATE "C", v_to::text COLLATE "C") || ':' || greatest(v_from::text COLLATE "C", v_to::text COLLATE "C"),
      '[Workspace: ' || v_title || '] ' || p_message, v_to, 'interchapter');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.send_workspace_message(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_workspace_message(uuid, text, text) TO authenticated;
