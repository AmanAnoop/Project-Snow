import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute, uuid } from "@/lib/api/org-route";
import { loadPaymentProvider } from "@/lib/payments/provider";
import { settleCheckout } from "@/lib/payments/settle";
import { createServiceClient } from "@/lib/supabase/server";

/** A parent is back from the payment page. Same check as /api/payments/confirm, opened by the parent link. */
export const POST = publicRoute(
  {
    name: "parent-pay-confirm",
    limit: { limit: 20, windowMs: 60_000 },
    body: z.object({ token: z.string().min(1).max(200), checkoutRef: uuid }),
  },
  async ({ body }) => {
    const service = await createServiceClient();
    const charge = await service.from("payments").select("id").eq("parent_pay_token", body.token).maybeSingle();
    if (charge.error) throw charge.error;
    if (!charge.data) return jsonError("We couldn't find that payment.", 404);
    const checkout = await service.from("payment_checkouts")
      .select("checkout_id").eq("id", body.checkoutRef).eq("payment_id", charge.data.id).maybeSingle();
    if (checkout.error) throw checkout.error;
    if (!checkout.data?.checkout_id) return jsonError("We couldn't find that payment.", 404);
    const provider = await loadPaymentProvider();
    if (!provider) return jsonError("We couldn't check this payment yet. Try again in a minute.", 503);
    const { status } = await settleCheckout(service, provider, checkout.data.checkout_id);
    return NextResponse.json({ status });
  },
);
