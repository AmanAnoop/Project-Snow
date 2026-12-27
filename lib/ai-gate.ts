import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getMemberRole } from "@/lib/api-org-role";
import { logError } from "@/lib/api/errors";
import { flagsFromEnv, mergeFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * May this person use AI for this chapter? Null to carry on, or the refusal.
 * The address check in middleware passes when any of a person's chapters has
 * AI on, so each AI route asks again about the chapter in the request.
 */
export async function aiRefused(supabase: SupabaseClient, userId: string, orgId: unknown): Promise<NextResponse | null> {
  if (typeof orgId !== "string" || !orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });
  // An active membership: not removed, suspended or still invited.
  if (!(await getMemberRole(supabase, userId, orgId))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const service = await createServiceClient();
  const [platform, chapter] = await Promise.all([
    service.from("platform_settings").select("value").eq("key", "feature_flags").maybeSingle(),
    service.from("organizations").select("settings").eq("id", orgId).maybeSingle(),
  ]);
  // A switch that can't be read is not taken to be on.
  if (platform.error || chapter.error) {
    logError("ai-gate", platform.error ?? chapter.error);
    return NextResponse.json({ error: "Couldn't check that just now. Try again." }, { status: 503 });
  }
  const saved = platform.data?.value;
  const flags = saved && typeof saved === "object" ? mergeFeatureFlags(saved as Record<string, boolean>) : flagsFromEnv();
  return resolveOrgFeatureFlags(flags, [chapter.data?.settings]).ai_assistant === true
    ? null
    : NextResponse.json({ error: "AI is switched off for your chapter." }, { status: 403 });
}
