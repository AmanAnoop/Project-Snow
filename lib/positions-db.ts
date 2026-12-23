import type { SupabaseClient } from "@supabase/supabase-js";
import { todayInZone } from "@/lib/datetime";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { getRolePermissions, type Permission, type RoleName } from "@/lib/permissions";
import { isCurrentHolder, isRolePositionKey } from "@/lib/positions";

export interface PositionHolder {
  id: string;
  user_id: string | null;
  member_id: string | null;
  name: string;
  starts_on: string | null;
  ends_on: string | null;
}

export interface PositionWithHolders {
  id: string;
  key: string;
  title: string;
  description: string | null;
  sort_order: number;
  /** Holders follow org_members.role; change them on the Members tab. */
  role_backed: boolean;
  holders: PositionHolder[];
  permissions: Permission[];
  sensitive: boolean;
}

/** Positions of an org with their current holders (names attached). */
export async function loadPositions(supabase: SupabaseClient, orgId: string): Promise<PositionWithHolders[]> {
  const [{ data: positions, error }, holderResult, grantResult, catalogResult, membershipResult, timeZone] = await Promise.all([
    supabase
      .from("org_positions")
      .select("id, key, title, description, sort_order")
      .eq("org_id", orgId)
      .order("sort_order")
      .order("title"),
    supabase
      .from("org_position_holders")
      .select("id, position_id, user_id, member_id, starts_on, ends_on")
      .eq("org_id", orgId),
    supabase.from("position_permissions").select("position_id, permission, org_positions!inner(org_id)")
      .eq("org_positions.org_id", orgId),
    supabase.from("permissions").select("key, sensitive"),
    supabase.from("org_members").select("user_id").eq("org_id", orgId)
      .not("status", "in", "(removed,pending_invite,inactive,suspended,alumni)"),
    loadOrgTimeZone(supabase, orgId),
  ]);
  const failed = error ?? holderResult.error ?? grantResult.error ?? catalogResult.error ?? membershipResult.error;
  if (failed) throw new Error(failed.message);
  const sensitive = new Set((catalogResult.data ?? []).filter((p) => p.sensitive).map((p) => p.key));
  const today = todayInZone(timeZone);

  const activeUsers = new Set((membershipResult.data ?? []).map((member) => member.user_id));
  const current = (holderResult.data ?? []).filter((h) => activeUsers.has(h.user_id) && isCurrentHolder(h, today));
  const userIds = [...new Set(current.map((h) => h.user_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (userIds.length > 0) {
    const { data: members } = await supabase
      .from("member_profiles")
      .select("user_id, full_name, preferred_name")
      .eq("org_id", orgId)
      .in("user_id", userIds);
    for (const m of members ?? []) {
      names.set(String(m.user_id), String(m.preferred_name || m.full_name || "Member"));
    }
  }

  return (positions ?? []).map((p) => {
    const fromRole = isRolePositionKey(String(p.key));
    const permissions = fromRole ? getRolePermissions(p.key as RoleName) :
      (grantResult.data ?? []).filter((g) => g.position_id === p.id).map((g) => g.permission as Permission).sort();
    return {
      id: String(p.id),
      key: String(p.key),
      title: String(p.title),
      description: (p.description as string | null) ?? null,
      sort_order: Number(p.sort_order ?? 0),
      role_backed: fromRole,
      permissions,
      sensitive: permissions.some((permission) => sensitive.has(permission)),
      holders: current
        .filter((h) => h.position_id === p.id)
        .map((h) => ({
          id: String(h.id),
          user_id: h.user_id ? String(h.user_id) : null,
          member_id: h.member_id ? String(h.member_id) : null,
          name: (h.user_id && names.get(String(h.user_id))) || "Member",
          starts_on: h.starts_on ?? null,
          ends_on: h.ends_on ?? null,
        })),
    };
  });
}

/** Current holder of a position (newest first), or null when vacant. */
export async function currentPositionHolder(
  supabase: SupabaseClient,
  orgId: string,
  key: string,
): Promise<string | null> {
  const { data } = await supabase.rpc("org_position_user_ids", { p_org_id: orgId, p_key: key });
  const first = Array.isArray(data) ? (data[0] as unknown) : null;
  if (typeof first === "string") return first;
  if (first && typeof first === "object") {
    const v = Object.values(first as Record<string, unknown>)[0];
    return typeof v === "string" ? v : null;
  }
  return null;
}

/** Titles for position keys used in an org ("risk_manager" → "Risk Chair"). */
export async function loadPositionTitles(
  supabase: SupabaseClient,
  orgId: string,
  keys: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(keys.filter(Boolean))];
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const { data } = await supabase.from("org_positions").select("key, title").eq("org_id", orgId).in("key", unique);
  for (const p of data ?? []) map.set(String(p.key), String(p.title));
  return map;
}

/**
 * For assigning a task to a position: the position (null if it doesn't
 * exist in this org) and its current holder as a task assignee (null when
 * the seat is vacant — the task moves to whoever takes it).
 */
export async function resolvePositionAssignee(
  supabase: SupabaseClient,
  orgId: string,
  key: string,
): Promise<{
  position: { key: string; title: string } | null;
  assignee: { userId: string; memberId: string | null; assigneeName: string } | null;
}> {
  const { data: position } = await supabase
    .from("org_positions")
    .select("key, title")
    .eq("org_id", orgId)
    .eq("key", key)
    .maybeSingle();
  if (!position) return { position: null, assignee: null };
  const userId = await currentPositionHolder(supabase, orgId, key);
  if (!userId) return { position: { key: String(position.key), title: String(position.title) }, assignee: null };
  const { data: member } = await supabase
    .from("member_profiles")
    .select("id, full_name")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return {
    position: { key: String(position.key), title: String(position.title) },
    assignee: {
      userId,
      memberId: member?.id ? String(member.id) : null,
      assigneeName: String(member?.full_name ?? position.title),
    },
  };
}
