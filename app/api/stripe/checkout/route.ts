import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { openDuesCheckout } from "@/lib/payments/checkout";
import { loadPaymentProvider } from "@/lib/payments/provider";
import { createServiceClient } from "@/lib/supabase/server";

/** Opens a card payment page for one charge. */
export const POST = orgRoute(
  {
    body: z.object({ paymentId: uuid, email: z.string().trim().email().optional().catch(undefined) }),
    // Read as the person: finance officers see every charge, a member their own.
    resolveOrgId: async ({ supabase, body }) => {
      const { data, error } = await supabase.from("payments").select("org_id").eq("id", body.paymentId).maybeSingle();
      if (error) throw error;
      return data?.org_id as string | undefined;
    },
  },
  async ({ request, user, body }) => {
    const result = await openDuesCheckout(await createServiceClient(), await loadPaymentProvider(), {
      paymentId: body.paymentId,
      email: body.email,
      returnPath: "/payments",
      userId: user.id,
      origin: new URL(request.url).origin,
    });
    return result.ok ? NextResponse.json({ url: result.url }) : jsonError(result.error, result.status, { code: result.code });
  },
);
