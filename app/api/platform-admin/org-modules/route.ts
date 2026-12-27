import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { requirePlatformAdmin } from "@/lib/platform-admin-auth";
import { DEFAULT_FEATURE_FLAGS, ORG_MODULES_SETTINGS_KEY } from "@/lib/platform-feature-flags";

/** Platform admin: switch modules on or off for one organization. */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const auth = await requirePlatformAdmin(supabase);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = await request.json().catch(() => null);
  const orgId = typeof body?.orgId === "string" ? body.orgId : null;
  const modules = body?.modules;
  if (!orgId || !modules || typeof modules !== "object" || Array.isArray(modules)) {
    return NextResponse.json({ error: "orgId and modules object required" }, { status: 400 });
  }

  const changes: Record<string, boolean> = {};
  for (const [flag, value] of Object.entries(modules as Record<string, unknown>)) {
    if (!(flag in DEFAULT_FEATURE_FLAGS) || typeof value !== "boolean") {
      return NextResponse.json({ error: `Unknown module or non-boolean value: ${flag}` }, { status: 400 });
    }
    changes[flag] = value;
  }

  const service = await createServiceClient();
  const { data: org, error: loadErr } = await service
    .from("organizations")
    .select("id, settings")
    .eq("id", orgId)
    .maybeSingle();
  if (loadErr) return dbError(loadErr, { where: "platform-admin.org-modules.PATCH" });
  if (!org) return NextResponse.json({ error: "Organization not found" }, { status: 404 });

  const settings = (org.settings && typeof org.settings === "object" ? org.settings : {}) as Record<string, unknown>;
  const stored = settings[ORG_MODULES_SETTINGS_KEY];
  const current = (stored && typeof stored === "object" ? stored : {}) as Record<string, boolean>;
  const next = { ...current, ...changes };

  const { error } = await service
    .from("organizations")
    .update({ settings: { ...settings, [ORG_MODULES_SETTINGS_KEY]: next } })
    .eq("id", orgId);
  if (error) return dbError(error, { where: "platform-admin.org-modules.PATCH" });

  const { data: { user } } = await supabase.auth.getUser();
  await service.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user?.id ?? null,
    action: "platform_org_modules_updated",
    resource_type: "organizations",
    resource_id: orgId,
    metadata: { changes },
  });

  return NextResponse.json({ orgId, modules: next });
}
