import { NextResponse } from "next/server";
import { z } from "zod";
import { logError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { canManageStripeConnect } from "@/lib/finance-access";
import { requires } from "@/lib/finance-permissions";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { isStripeConnectEnabled } from "@/lib/stripe-connect";
import { syncOrgStripeConnectSettings } from "@/lib/stripe-connect-sync";
import { createServiceClient } from "@/lib/supabase/server";

export const POST = orgRoute(
  { body: z.object({ orgId: uuid }), authorize: (ctx) => canManageStripeConnect(ctx.role) && requires("view_payments")(ctx) },
  async ({ user, orgId }) => {
    await ensurePlatformSecretsLoaded();
    if (!isStripeConnectEnabled()) return jsonError("Card payments are not set up on TouseOS yet.", 503);
    // Stripe details are written by the server only; the role was checked above.
    const service = await createServiceClient();
    const { data: org, error } = await service.from("organizations").select("stripe_account_id").eq("id", orgId).maybeSingle();
    if (error) throw error;
    if (!org?.stripe_account_id) return jsonError("Your chapter has not connected a Stripe account yet.", 400);

    let status: Awaited<ReturnType<typeof syncOrgStripeConnectSettings>>;
    try {
      status = await syncOrgStripeConnectSettings(service, orgId, org.stripe_account_id);
    } catch (err) {
      logError("stripe.connect.sync", err);
      return jsonError("We couldn't check your Stripe account. Try again in a minute.", 502);
    }
    const logged = await service.from("audit_logs").insert({
      org_id: orgId, actor_id: user.id, action: "stripe_connect_synced", resource_type: "organizations", resource_id: orgId, metadata: status,
    });
    if (logged.error) logError("stripe.connect.sync", logged.error);
    return NextResponse.json({ ok: true, chargesEnabled: status.chargesEnabled, detailsSubmitted: status.detailsSubmitted });
  },
);
