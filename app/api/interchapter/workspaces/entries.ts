/** Each item of a shared workspace is its own row (migration 341); this puts them back in the shape the page reads. */
import type { SupabaseClient } from "@supabase/supabase-js";

type Entry = { id: string; kind: string; key: string | null; data: Record<string, unknown>; done: boolean; created_at: string };

export async function withEntries(supabase: SupabaseClient, workspace: Record<string, unknown>) {
  // The database returns a limited number of rows at a time, so read until none are left.
  const rows: Entry[] = [];
  for (;;) {
    const { data, error } = await supabase
      .from("interchapter_workspace_entries")
      .select("id, kind, key, data, done, created_at")
      .eq("workspace_id", workspace.id as string)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(rows.length, rows.length + 999);
    if (error) return { error };
    if (!data?.length) break;
    rows.push(...(data as Entry[]));
  }
  const of = (kind: string) => rows.filter((r) => r.kind === kind);
  return {
    workspace: {
      ...workspace,
      shared_tasks: of("task").map((r) => ({ ...r.data, id: r.id, done: r.done })),
      guest_list: of("guest").map((r) => r.data),
      chat_messages: of("message").map((r) => ({ ...r.data, id: r.id, created_at: r.created_at })),
      shared_budget: { ...(workspace.shared_budget as object | null), line_items: of("budget_line").map((r) => r.data) },
      shared_documents: of("document").map((r) => ({ ...r.data, id: r.id, created_at: r.created_at })),
      risk_checklist: Object.fromEntries(of("risk").map((r) => [r.key, r.done])),
    },
  };
}
