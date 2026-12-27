import type { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAnyPermission } from "@/lib/api-org-role";

/** Who may record a paper copy for a player (migration 372). Null when they may. */
export const denyWaiverRecording = (supabase: SupabaseClient, orgId: string): Promise<NextResponse | null> =>
  requireAnyPermission(supabase, orgId, ["record_waivers", "manage_waivers"]);
