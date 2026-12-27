import type { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requirePermission } from "@/lib/api-org-role";
import { WAIVER_RECORDING_ROLES } from "@/lib/sports-waiver-types";

/** Who may record a paper copy for a player: these roles, and anyone with "Manage waivers". Null when they may. */
export async function denyWaiverRecording(supabase: SupabaseClient, orgId: string, role: string): Promise<NextResponse | null> {
  const denied = await requirePermission(supabase, orgId, "manage_waivers");
  // A failed check is not a no: ask the person to try again.
  if (!denied || denied.status !== 403) return denied;
  return (WAIVER_RECORDING_ROLES as readonly string[]).includes(role) ? null : denied;
}
