import type { SupabaseClient } from "@supabase/supabase-js";

export interface ResolvedAssignee {
  userId: string | null;
  memberId: string | null;
  assigneeName: string;
}

/** Resolve assignee_name to member user_id for RLS and notifications. */
export async function resolveAssigneeUserId(
  supabase: SupabaseClient,
  orgId: string,
  assigneeName: string | null | undefined,
): Promise<string | null> {
  const one = await resolveAssignees(supabase, orgId, assigneeName ? [assigneeName] : []);
  return one[0]?.userId ?? null;
}

/** Resolve one or more assignee names to member rows. */
export async function resolveAssignees(
  supabase: SupabaseClient,
  orgId: string,
  names: string[],
): Promise<ResolvedAssignee[]> {
  const trimmed = names.map((n) => n.trim()).filter(Boolean);
  if (!trimmed.length) return [];

  const { data: members } = await supabase
    .from("member_profiles")
    .select("id, user_id, full_name, preferred_name")
    .eq("org_id", orgId)
    .not("user_id", "is", null);

  const results: ResolvedAssignee[] = [];
  for (const name of trimmed) {
    const lower = name.toLowerCase();
    const match = (members ?? []).find((m) => {
      const full = String(m.full_name ?? "").toLowerCase();
      const pref = String(m.preferred_name ?? "").toLowerCase();
      return full === lower || pref === lower || full.startsWith(lower) || lower.startsWith(full.split(" ")[0] ?? "");
    });
    results.push({
      userId: match?.user_id ? String(match.user_id) : null,
      memberId: match?.id ? String(match.id) : null,
      assigneeName: match ? String(match.full_name ?? name) : name,
    });
  }
  return results;
}

/**
 * Exactly the members picked, by their roster id in this chapter, in the order
 * picked. Two people can share a name, so names are never used to find them.
 * Null when one of them isn't in this chapter. Throws when the roster can't be read.
 */
export async function resolveMembers(supabase: SupabaseClient, orgId: string, memberIds: string[]): Promise<ResolvedAssignee[] | null> {
  const ids = [...new Set(memberIds)];
  if (!ids.length) return [];
  const { data, error } = await supabase.from("member_profiles").select("id, user_id, full_name").eq("org_id", orgId).in("id", ids);
  if (error) throw error;
  const byId = new Map((data ?? []).map((m) => [String(m.id), m]));
  if (ids.some((id) => !byId.has(id))) return null;
  return ids.map((id) => {
    const m = byId.get(id)!;
    return { memberId: id, userId: m.user_id ? String(m.user_id) : null, assigneeName: String(m.full_name) };
  });
}

/** Saves who a task is for. Throws when any part can't be saved. */
export async function syncTaskAssignees(
  supabase: SupabaseClient,
  taskId: string,
  assignees: ResolvedAssignee[],
) {
  const cleared = await supabase.from("task_assignees").delete().eq("task_id", taskId);
  if (cleared.error) throw cleared.error;

  const rows = assignees
    // A member who hasn't signed up yet is kept by their roster entry.
    .filter((a) => a.userId || a.memberId)
    .map((a) => ({
      task_id: taskId,
      user_id: a.userId,
      member_id: a.memberId,
      assignee_name: a.assigneeName,
    }));

  if (rows.length) {
    const saved = await supabase.from("task_assignees").insert(rows);
    if (saved.error) throw saved.error;
  }

  const primary = assignees[0];
  if (primary) {
    const named = await supabase.from("tasks").update({
      assignee_name: assignees.length > 1
        ? `${primary.assigneeName} +${assignees.length - 1} more`
        : primary.assigneeName,
      assigned_to: primary.userId,
    }).eq("id", taskId);
    if (named.error) throw named.error;
  }
}
