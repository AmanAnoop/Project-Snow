import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { refusesChange } from "@/lib/chapter-features";
import { rideCleanupProblem } from "@/lib/rides/cleanup-check";
import { requirePlatformAdmin } from "@/lib/platform-admin-auth";
import { getStoredFeatureFlags, ORG_MODULES_SETTINGS_KEY } from "@/lib/platform-feature-flags";
import { createClient, createServiceClient } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "no-store" };
const asModules = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const change = z.object({ orgId: z.string().uuid(), modules: z.record(z.string(), z.boolean()).refine((m) => Object.keys(m).length > 0) });

/** Platform staff: one chapter's features, the platform's own switches, and who changed what. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const auth = await requirePlatformAdmin(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const orgId = z.string().uuid().safeParse(new URL(request.url).searchParams.get("org_id")).data;
  if (!orgId) return NextResponse.json({ error: "We couldn't find that chapter." }, { status: 404 });
  const service = await createServiceClient();
  const [org, platform, log, ridesProblem] = await Promise.all([
    service.from("organizations").select("id, name, settings").eq("id", orgId).maybeSingle(),
    getStoredFeatureFlags(service),
    service.from("audit_logs").select("id, actor_id, metadata, created_at").eq("org_id", orgId).eq("action", "platform_org_modules_updated").order("created_at", { ascending: false }).limit(20),
    rideCleanupProblem(service),
  ]);
  if (org.error) return dbError(org.error, { where: "platform-admin.org-modules.GET" });
  if (log.error) return dbError(log.error, { where: "platform-admin.org-modules.GET" });
  if (!org.data) return NextResponse.json({ error: "We couldn't find that chapter." }, { status: 404 });

  const actors = [...new Set((log.data ?? []).flatMap((l) => (l.actor_id ? [String(l.actor_id)] : [])))];
  const people = actors.length ? (await service.from("profiles").select("id, full_name").in("id", actors)).data ?? [] : [];
  const nameOf = new Map(people.map((p) => [String(p.id), String(p.full_name || "Platform staff")]));
  return NextResponse.json({
    org: { id: org.data.id, name: org.data.name },
    modules: asModules(asModules(org.data.settings)[ORG_MODULES_SETTINGS_KEY]),
    platform,
    /** Ready to use, but not right now: why, by feature. */
    notNow: ridesProblem ? { safe_rides: ridesProblem } : {},
    history: (log.data ?? []).map((l) => ({ id: l.id, at: l.created_at, by: nameOf.get(String(l.actor_id)) ?? "Platform staff", changes: asModules(asModules(l.metadata).changes) })),
  }, { headers: NO_STORE });
}

/** Platform staff: switch features on or off for one chapter. Saved together with who did it (migration 355). */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const auth = await requirePlatformAdmin(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = change.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Say which chapter, and which features are on or off." }, { status: 400 });
  const { orgId, modules } = body.data;
  for (const [key, on] of Object.entries(modules)) {
    const refused = refusesChange(key, on);
    if (refused) return NextResponse.json({ error: refused }, { status: 400 });
  }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const service = await createServiceClient();
  if (modules.safe_rides === true) {
    const problem = await rideCleanupProblem(service);
    if (problem) return NextResponse.json({ error: problem }, { status: 409 });
  }
  const { data, error } = await service.rpc("platform_set_org_modules", { p_org_id: orgId, p_changes: modules, p_actor: user.id });
  if (error) return dbError(error, { where: "platform-admin.org-modules.PATCH", fallback: "That wasn't changed. Try again." });
  if (!data) return NextResponse.json({ error: "We couldn't find that chapter." }, { status: 404 });
  return NextResponse.json({ orgId, modules: data }, { headers: NO_STORE });
}
