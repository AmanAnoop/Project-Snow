import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveTimeZone } from "@/lib/datetime";

export async function getJobTimeZones(supabase: SupabaseClient, orgIds: string[]) {
  const ids = [...new Set(orgIds)];
  const zones = new Map<string, string>();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { data, error } = await supabase.from("organizations")
      .select("id, timezone").in("id", ids.slice(offset, offset + 100));
    if (error) throw error;
    for (const row of data ?? []) zones.set(String(row.id), resolveTimeZone(row.timezone));
  }
  return zones;
}
