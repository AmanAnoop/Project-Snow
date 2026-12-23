import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveActiveOrgId } from "@/lib/active-org-client";
import type { RoleName } from "@/lib/permissions";
import { resolveTimeZone } from "@/lib/datetime";

export interface ActiveMembership {
  orgId: string;
  role: RoleName;
  orgType: string;
  orgName: string;
  /** IANA zone the chapter runs on (organizations.timezone). */
  orgTimeZone: string;
}

/** Resolve the user's active org membership (cookie-aware). */
export async function loadActiveMembership(
  supabase: SupabaseClient,
  userId: string,
  preferredOrgId?: string | null,
): Promise<ActiveMembership | null> {
  const { data: memberships } = await supabase
    .from("org_members")
    .select("org_id, role, organizations(*)")
    .eq("user_id", userId)
    .not("status", "in", "(removed,pending_invite,suspended)");

  if (!memberships?.length) return null;

  const activeId = resolveActiveOrgId(memberships, preferredOrgId);
  const row = memberships.find((m) => m.org_id === activeId);
  if (!row) return null;

  // organizations(*) rather than a column list, so a database that has not
  // yet got the timezone column still loads.
  const org = row.organizations as { type?: string; name?: string; timezone?: string | null } | null;

  return {
    orgId: row.org_id,
    role: String(row.role ?? "general_member") as RoleName,
    orgType: String(org?.type ?? "general_org"),
    orgName: String(org?.name ?? "Organization"),
    orgTimeZone: resolveTimeZone(org?.timezone),
  };
}
