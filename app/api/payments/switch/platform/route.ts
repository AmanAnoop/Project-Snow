import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { jsonError, userRoute } from "@/lib/api/org-route";
import { PLATFORM_MODE_KEY, loadPlatformMode } from "@/lib/payments/switch";
import { requirePlatformAdmin } from "@/lib/platform-admin-auth";
import { createServiceClient } from "@/lib/supabase/server";

/** The switch above every chapter's own. Platform admins only. */
export const GET = userRoute({}, async ({ supabase }) => {
  const admin = await requirePlatformAdmin(supabase);
  if (!admin.ok) return jsonError("You don't have permission to do this.", admin.status);
  return NextResponse.json({ mode: await loadPlatformMode((await createServiceClient()) as SupabaseClient) });
});

export const POST = userRoute({ body: z.object({ mode: z.enum(["off", "test", "live"]) }) }, async ({ supabase, user, body }) => {
  const admin = await requirePlatformAdmin(supabase);
  if (!admin.ok) return jsonError("You don't have permission to do this.", admin.status);
  if (body.mode === "live") return jsonError("Real card payments are locked. Only test mode is available.", 403);
  const service = await createServiceClient();
  const { error } = await service.from("platform_settings").upsert({ key: PLATFORM_MODE_KEY, value: { mode: body.mode } }, { onConflict: "key" });
  if (error) throw error;
  const logged = await service.from("audit_logs").insert({
    org_id: null, actor_id: user.id, action: "platform_payment_mode_changed", resource_type: "platform_settings", resource_id: PLATFORM_MODE_KEY, metadata: { mode: body.mode },
  });
  if (logged.error) throw logged.error;
  return NextResponse.json({ mode: body.mode });
});
