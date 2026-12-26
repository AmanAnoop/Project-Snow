import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getStoredFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";

/**
 * The switch check for the chapter named in the request. The address check in
 * middleware passes when any of a person's chapters has the module, so each
 * route asks again about this one. Returns the refusal, or null to carry on.
 * Who may do what is still decided by the route and the database.
 */
export async function moduleOff(orgIds: string[], flag: "interchapter" | "vendors"): Promise<NextResponse | null> {
  const service = await createServiceClient();
  const [platform, { data }] = await Promise.all([
    getStoredFeatureFlags(service),
    service.from("organizations").select("settings").in("id", orgIds),
  ]);
  const settings = (data ?? []).map((org) => org.settings);
  if (resolveOrgFeatureFlags(platform, settings)[flag] !== false) return null;
  return NextResponse.json({ error: "This is switched off for your chapter." }, { status: 403 });
}
