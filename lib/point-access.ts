import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getMemberRole, requirePermission } from "@/lib/api-org-role";

/**
 * Whether the signed-in person manages points here, by role or seat, for
 * lists that show managers everyone and members their own. `refused` is the
 * answer to send when they have no current membership or it can't be checked.
 */
export async function pointsAccess(
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
): Promise<{ refused: NextResponse } | { refused: null; manages: boolean }> {
  const denied = await requirePermission(supabase, orgId, "manage_points");
  if (!denied) return { refused: null, manages: true };
  if (denied.status !== 403) return { refused: denied };
  return (await getMemberRole(supabase, userId, orgId)) ? { refused: null, manages: false } : { refused: denied };
}

export async function getMemberProfileForUser(
  supabase: SupabaseClient,
  orgId: string,
  userId: string,
) {
  const { data } = await supabase
    .from("member_profiles")
    .select("id, full_name, user_id")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return data;
}
