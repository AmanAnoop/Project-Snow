import type { SupabaseClient } from "@supabase/supabase-js";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { todayInZone } from "@/lib/datetime";

/** Today for this chapter, as YYYY-MM-DD. */
export async function orgToday(supabase: SupabaseClient, orgId: string): Promise<string> {
  return todayInZone(await loadOrgTimeZone(supabase, orgId));
}

/** Whether a team waiver counts today: completed, and through its last day. The end is saved as a day, at midnight UTC. */
export function waiverCounts(waiver: { status: string | null; expires_at?: string | null }, today: string): boolean {
  return waiver.status === "completed" && (!waiver.expires_at || waiver.expires_at.slice(0, 10) >= today);
}
