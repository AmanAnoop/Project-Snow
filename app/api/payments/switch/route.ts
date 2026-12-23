import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { createServiceClient } from "@/lib/supabase/server";

/** Turns a chapter's card payments off or to test mode. Real payments are locked. */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid, mode: z.enum(["off", "test", "live"]) }), authorize: requires("manage_payments") },
  async ({ user, orgId, body }) => {
    if (body.mode === "live") return jsonError("Real card payments are locked. Only test mode is available.", 403);
    const service = await createServiceClient();
    const { error } = await service.from("org_payment_settings")
      .upsert({ org_id: orgId, mode: body.mode, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "org_id" });
    if (error) throw error;
    const logged = await service.from("audit_logs").insert({
      org_id: orgId, actor_id: user.id, action: "payment_mode_changed", resource_type: "organizations", resource_id: orgId, metadata: { mode: body.mode },
    });
    if (logged.error) throw logged.error;
    return NextResponse.json({ mode: body.mode });
  },
);
