import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";

/** Pass settings for the authorized chapter in the current request. */
export async function boardsEnabled(service: SupabaseClient, chapterSettings: unknown): Promise<boolean> {
  const flags = await getStoredFeatureFlags(service);
  return resolveOrgFeatureFlags(flags, [chapterSettings]).boards;
}

/** The house builder's own switch, for the authorized chapter in the current request. */
export async function houseBuilderEnabled(service: SupabaseClient, chapterSettings: unknown): Promise<boolean> {
  const flags = await getStoredFeatureFlags(service);
  return resolveOrgFeatureFlags(flags, [chapterSettings]).house_builder;
}
