import { NextResponse } from "next/server";
import { z } from "zod";
import { logError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { canManageStripeConnect } from "@/lib/finance-access";
import { requires } from "@/lib/finance-permissions";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import {
  createConnectOnboardingLink,
  createExpressConnectAccount,
  getConnectAccountStatus,
  isStripeConnectEnabled,
} from "@/lib/stripe-connect";
import { createServiceClient } from "@/lib/supabase/server";

const NOT_SET_UP = "Card payments are not set up on TouseOS yet. You can still charge dues and log cash or checks.";
const NO_ANSWER = "Stripe didn't answer. Try again in a minute.";

export const GET = orgRoute(
  { query: z.object({ org_id: uuid }), authorize: (ctx) => canManageStripeConnect(ctx.role) && requires("view_payments")(ctx) },
  async ({ orgId }) => {
    await ensurePlatformSecretsLoaded();
    if (!isStripeConnectEnabled()) return jsonError(NOT_SET_UP, 503, { enabled: false });
    const service = await createServiceClient();
    const { data: org, error } = await service.from("organizations").select("stripe_account_id").eq("id", orgId).maybeSingle();
    if (error) throw error;
    if (!org?.stripe_account_id) return NextResponse.json({ enabled: true, connected: false, chargesEnabled: false, detailsSubmitted: false });
    try {
      const status = await getConnectAccountStatus(org.stripe_account_id);
      return NextResponse.json({
        enabled: true,
        connected: true,
        chargesEnabled: status.chargesEnabled,
        payoutsEnabled: status.payoutsEnabled,
        detailsSubmitted: status.detailsSubmitted,
        requirementsDue: status.requirements,
      });
    } catch (err) {
      logError("stripe.connect", err);
      return jsonError(NO_ANSWER, 502);
    }
  },
);

/** Opens Stripe's own form for the chapter's own account, making the account first if there is none. */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid }), authorize: (ctx) => canManageStripeConnect(ctx.role) && requires("view_payments")(ctx) },
  async ({ request, user, orgId }) => {
    await ensurePlatformSecretsLoaded();
    if (!isStripeConnectEnabled()) return jsonError(NOT_SET_UP, 503);
    const service = await createServiceClient();
    const { data: org, error } = await service.from("organizations").select("stripe_account_id, contact_email").eq("id", orgId).maybeSingle();
    if (error) throw error;
    if (!org) return jsonError("We couldn't find that chapter.", 404);

    let accountId = org.stripe_account_id as string | null;
    try {
      if (!accountId) {
        const email = (org.contact_email as string | null) ?? user.email;
        if (!email) return jsonError("Add a contact email for your chapter first.", 400);
        const account = await createExpressConnectAccount(email, orgId);
        // Only if nobody else connected one in the meantime.
        const { data: saved, error: saveError } = await service.from("organizations").update({ stripe_account_id: account.id })
          .eq("id", orgId).is("stripe_account_id", null).select("id");
        if (saveError) throw saveError;
        if (saved?.length) {
          accountId = account.id;
          const logged = await service.from("audit_logs").insert({
            org_id: orgId, actor_id: user.id, action: "stripe_connect_account_created", resource_type: "organizations", resource_id: orgId,
            metadata: { stripe_account_id: accountId },
          });
          if (logged.error) logError("stripe.connect", logged.error);
        } else {
          const { data: current, error: currentError } = await service.from("organizations").select("stripe_account_id").eq("id", orgId).single();
          if (currentError) throw currentError;
          accountId = String(current.stripe_account_id);
        }
      }
      const url = await createConnectOnboardingLink({ accountId, orgId, origin: new URL(request.url).origin });
      return NextResponse.json({ url });
    } catch (err) {
      logError("stripe.connect", err);
      return jsonError("We couldn't open Stripe. Nothing was changed. Try again in a minute.", 502);
    }
  },
);
