import { NextResponse } from "next/server";
import { z } from "zod";
import { logError } from "@/lib/api/errors";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { loadPaymentProvider } from "@/lib/payments/provider";
import { ProviderRefusedError } from "@/lib/payments/types";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Refunds a card payment, or records money handed back in person.
 * The refund is saved first and the provider is asked with its id, so a lost
 * answer never sends money twice. The form's key does the same for a repeat.
 * Nothing is recorded as returned until the provider says it succeeded.
 */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      paymentId: uuid,
      amount: z.coerce.number().min(0.01).max(1_000_000).optional(),
      reason: z.string().trim().max(500).nullish(),
      stripeRefund: z.boolean().default(false),
      /** Made by the form, so sending it twice is one refund. */
      requestKey: uuid.optional(),
    }),
    authorize: requires("manage_payments"),
  },
  async ({ user, orgId, body }) => {
    const provider = body.stripeRefund ? await loadPaymentProvider() : null;
    if (body.stripeRefund && !provider) return jsonError("Card refunds aren't available right now. Nothing was changed.", 503);

    const service = await createServiceClient();
    const { data, error } = await service.rpc("start_payment_refund", {
      p_org: orgId,
      p_payment: body.paymentId,
      p_amount_cents: body.amount === undefined ? null : Math.round(body.amount * 100),
      p_card: body.stripeRefund,
      p_reason: body.reason ?? null,
      p_actor: user.id,
      p_request_key: body.requestKey ?? null,
    });
    if (error) throw error;
    const refund = data as { refund_id: string; amount_cents: number; provider_payment_id: string | null };

    let providerRefundId: string | null = null;
    // Decided by the saved refund, not by this request: it may be finishing
    // an earlier card refund whose answer never arrived.
    if (refund.provider_payment_id) {
      const cardProvider = provider ?? (await loadPaymentProvider());
      if (!cardProvider) return jsonError("An earlier card refund on this charge is still being confirmed. Try again later.", 503);
      try {
        const sent = await cardProvider.refund({
          paymentRef: refund.provider_payment_id,
          amountCents: refund.amount_cents,
          key: `refund:${refund.refund_id}`,
        });
        if (sent.status !== "succeeded") {
          // The saved refund stays "processing", so the next try asks about this one.
          return NextResponse.json({
            pending: true,
            message: "The refund is on its way but not confirmed yet, so the charge hasn't changed. Press Refund again later to check. It won't be sent twice.",
          }, { status: 202 });
        }
        providerRefundId = sent.id;
      } catch (err) {
        logError("payments.refund", err);
        if (!(err instanceof ProviderRefusedError)) {
          return jsonError("We couldn't confirm the refund. Press Refund again to finish it. It won't be sent twice.", 502);
        }
        const undo = await service.rpc("finish_payment_refund", { p_refund: refund.refund_id, p_ok: false });
        if (undo.error) throw undo.error;
        return jsonError("Stripe refused this refund. Nothing was changed.", 502);
      }
    }

    const finished = await service.rpc("finish_payment_refund", { p_refund: refund.refund_id, p_ok: true, p_provider_refund_id: providerRefundId });
    if (finished.error) throw finished.error;
    void triggerBudgetSyncForOrg(orgId, user.id);
    return NextResponse.json({ success: true, refunded: refund.amount_cents / 100, payment: finished.data });
  },
);
