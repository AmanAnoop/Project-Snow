import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { flagsFromEnv, mergeFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";

/**
 * Is GreekMatch on for this chapter, for this member? Anything that can't be
 * read counts as no.
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const off = NextResponse.json({ on: false });
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return off;

  const member = await supabase.from("org_members").select("status").eq("org_id", orgId).eq("user_id", user.id).maybeSingle();
  if (member.error || !member.data || ["removed", "pending_invite", "suspended"].includes(String(member.data.status))) return off;

  const service = await createServiceClient();
  const [platform, org] = await Promise.all([
    service.from("platform_settings").select("value").eq("key", "feature_flags").maybeSingle(),
    service.from("organizations").select("type, settings").eq("id", orgId).maybeSingle(),
  ]);
  if (platform.error || org.error || !org.data || !["fraternity", "sorority"].includes(String(org.data.type))) return off;

  const saved = platform.data?.value;
  const flags = saved && typeof saved === "object" ? mergeFeatureFlags(saved as Record<string, boolean>) : flagsFromEnv();
  return NextResponse.json({ on: resolveOrgFeatureFlags(flags, [org.data.settings]).greekmatch === true });
}
