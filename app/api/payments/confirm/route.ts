import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/api-org-role";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { loadPaymentProvider } from "@/lib/payments/provider";
import { settleCheckout } from "@/lib/payments/settle";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * The payer is back from the payment page. Being back proves nothing, so this
 * asks the provider what happened. The provider's own notice does the same;
 * whichever is first records it.
 */
export const POST = orgRoute(
  {
    body: z.object({ checkoutRef: uuid }),
    resolveOrgId: async ({ body }) => {
      const service = await createServiceClient();
      const { data, error } = await service.from("payment_checkouts").select("org_id").eq("id", body.checkoutRef).maybeSingle();
      if (error) throw error;
      return data?.org_id as string | undefined;
    },
  },
  async ({ supabase, user, orgId, body }) => {
    const service = await createServiceClient();
    const { data: checkout, error } = await service.from("payment_checkouts")
      .select("payment_id, checkout_id").eq("id", body.checkoutRef).eq("org_id", orgId).maybeSingle();
    if (error) throw error;

    let allowed = !(await requirePermission(supabase, orgId, "manage_payments"));
    if (!allowed && checkout?.payment_id) {
      const charge = await service.from("payments").select("member_id").eq("id", checkout.payment_id).maybeSingle();
      if (charge.error) throw charge.error;
      if (charge.data?.member_id) {
        const member = await service.from("member_profiles").select("id")
          .eq("id", charge.data.member_id).eq("org_id", orgId).eq("user_id", user.id).maybeSingle();
        if (member.error) throw member.error;
        allowed = Boolean(member.data);
      }
    }
    if (!allowed || !checkout?.checkout_id) return jsonError("We couldn't find that.", 404);

    const provider = await loadPaymentProvider();
    if (!provider) return jsonError("We couldn't check this payment yet. It will show here once it is confirmed.", 503);
    const { status, refundPending } = await settleCheckout(service, provider, checkout.checkout_id);
    return NextResponse.json({ status, refundPending });
  },
);
