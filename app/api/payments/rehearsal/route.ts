import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { openRehearsal, refundRehearsal } from "@/lib/payments/checkout";
import { loadPaymentProvider } from "@/lib/payments/provider";
import { createServiceClient } from "@/lib/supabase/server";

/** The $1 test: pay $1 with a test card, then refund it. Both must work before members can pay by card. */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid, action: z.enum(["pay", "refund"]) }), authorize: requires("manage_payments") },
  async ({ request, user, orgId, body }) => {
    const service = await createServiceClient();
    const provider = await loadPaymentProvider();
    if (body.action === "pay") {
      const opened = await openRehearsal(service, provider, {
        orgId, userId: user.id, returnPath: "/settings?tab=integrations", origin: new URL(request.url).origin,
      });
      return opened.ok ? NextResponse.json({ url: opened.url }) : jsonError(opened.error, opened.status, { code: opened.code });
    }
    const result = await refundRehearsal(service, provider, orgId);
    if (!result.ok && result.pending) return NextResponse.json({ passed: false, pending: true, message: result.error }, { status: 202 });
    if (!result.ok) return jsonError(result.error, result.status);
    const { error } = await service.from("audit_logs").insert({
      org_id: orgId, actor_id: user.id, action: "payment_test_passed", resource_type: "organizations", resource_id: orgId, metadata: {},
    });
    if (error) throw error;
    return NextResponse.json({ passed: true });
  },
);
