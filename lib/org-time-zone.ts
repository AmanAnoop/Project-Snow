import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_TIME_ZONE, resolveTimeZone } from "@/lib/datetime";

/**
 * The chapter's time zone. Reads `organizations(*)` rather than naming the
 * column so a database without migration 074 still answers (with the default).
 */
export async function loadOrgTimeZone(supabase: SupabaseClient, orgId: string): Promise<string> {
  const { data } = await supabase.from("organizations").select("*").eq("id", orgId).maybeSingle();
  return resolveTimeZone((data as { timezone?: string | null } | null)?.timezone ?? DEFAULT_TIME_ZONE);
}

/** Time zones for several orgs at once (unknown orgs get the default). */
export async function loadOrgTimeZones(supabase: SupabaseClient, orgIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(orgIds)].filter(Boolean);
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const { data } = await supabase.from("organizations").select("*").in("id", ids);
  for (const row of (data ?? []) as Array<{ id: string; timezone?: string | null }>) {
    map.set(String(row.id), resolveTimeZone(row.timezone));
  }
  return map;
}
