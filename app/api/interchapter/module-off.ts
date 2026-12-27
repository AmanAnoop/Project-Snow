import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/server";
import { logError } from "@/lib/api/errors";
import { flagsFromEnv, mergeFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";

type Flag = "interchapter" | "vendors";

const refused = () => NextResponse.json({ error: "This is switched off for your chapter." }, { status: 403 });

/** A switch that can't be read is not taken to be on. */
export function cantCheck(error: unknown): NextResponse {
  logError("module-off", error);
  return NextResponse.json({ error: "Couldn't check that just now. Try again." }, { status: 503 });
}

/** The platform-wide switches. */
async function platformFlags(service: Awaited<ReturnType<typeof createServiceClient>>) {
  // Read here, not with getStoredFeatureFlags, which treats a failed read as "nothing saved".
  const { data, error } = await service.from("platform_settings").select("value").eq("key", "feature_flags").maybeSingle();
  const saved = data?.value;
  return { error, flags: saved && typeof saved === "object" ? mergeFeatureFlags(saved as Record<string, boolean>) : flagsFromEnv() };
}

/** Of these chapters, the ones with shared events on: the only ones others can find. */
export async function chaptersWithSharedEvents<T extends { settings?: unknown }>(chapters: T[]) {
  const { flags, error } = await platformFlags(await createServiceClient());
  if (error) return { off: cantCheck(error) };
  return { chapters: chapters.filter((c) => resolveOrgFeatureFlags(flags, [c.settings]).interchapter) };
}

/**
 * The switch check for the chapter named in the request. The address check in
 * middleware passes when any of a person's chapters has the module, so each
 * route asks again about this one. Returns the refusal, or null to carry on.
 * Who may do what is still decided by the route and the database.
 */
export async function moduleOff(orgIds: string[], flag: Flag): Promise<NextResponse | null> {
  const service = await createServiceClient();
  const [platform, chapters] = await Promise.all([
    platformFlags(service),
    service.from("organizations").select("settings").in("id", orgIds),
  ]);
  if (platform.error || chapters.error) return cantCheck(platform.error ?? chapters.error);
  const settings = (chapters.data ?? []).map((org) => org.settings);
  return resolveOrgFeatureFlags(platform.flags, settings)[flag] === false ? refused() : null;
}

/**
 * The caller's own chapters are what count: a chapter named in the request
 * must be one of them, and with none named, any of them will do.
 */
export async function ownChapterOff(supabase: SupabaseClient, userId: string, orgId: string | null): Promise<NextResponse | null> {
  const { data, error } = await supabase.from("org_members").select("org_id")
    .eq("user_id", userId).not("status", "in", "(removed,pending_invite,suspended)");
  if (error) return cantCheck(error);
  const mine = (data ?? []).map((m) => m.org_id as string);
  const asked = orgId ? mine.filter((id) => id === orgId) : mine;
  return asked.length ? moduleOff(asked, "interchapter") : refused();
}
