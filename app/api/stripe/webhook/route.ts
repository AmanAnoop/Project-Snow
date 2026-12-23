import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/api/errors";
import { warmIntegrationSecrets } from "@/lib/integrations";
import { tellTreasurer } from "@/lib/payments/notify";
import { getPaymentProvider } from "@/lib/payments/provider";
import { settleCheckout } from "@/lib/payments/settle";
import { readStripeNotice } from "@/lib/payments/stripe-test";
import type { ProviderNotice } from "@/lib/payments/types";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Notices from Stripe. Anything but a 2xx makes Stripe send the notice again,
 * so every failure below answers 500 rather than losing a payment. Each step
 * is safe to repeat; the money itself is counted once by the database.
 */
export async function POST(request: Request) {
  await warmIntegrationSecrets();
  const body = await request.text();
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "No signature" }, { status: 400 });

  let notice: ProviderNotice;
  try {
    notice = readStripeNotice(body, signature);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  if (notice.livemode) {
    // Real payments are locked, so nothing here can have caused this.
    logError("stripe.webhook", new Error(`Ignored a notice about real money: ${notice.id}`));
    return NextResponse.json({ received: true, ignored: true });
  }

  try {
    await handle((await createServiceClient()) as SupabaseClient, notice);
    return NextResponse.json({ received: true });
  } catch (err) {
    logError(`stripe.webhook ${notice.type} ${notice.id}`, err);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}

async function handle(service: SupabaseClient, notice: ProviderNotice): Promise<void> {
  if (notice.type === "checkout") {
    const provider = getPaymentProvider();
    if (!provider) throw new Error("No payment provider to check this checkout with");
    const result = await settleCheckout(service, provider, notice.checkoutId);
    if (result.status === "unknown") logError("stripe.webhook", new Error(`No record of checkout ${notice.checkoutId}`));
    if (result.refundPending) throw new Error(`Overpayment on ${notice.checkoutId} still has to be sent back`);
    return;
  }

  if (notice.type === "dispute") {
    if (notice.state === "lost") {
      // The receipt already says disputed. The treasurer decides what is owed now.
      const { data: lost, error: lostError } = await service.from("payment_receipts").select("org_id")
        .eq("provider_payment_id", notice.paymentRef).eq("kind", "payment").limit(1).maybeSingle();
      if (lostError) throw lostError;
      if (lost) {
        await tellTreasurer(service, String(lost.org_id), {
          type: "payment_disputed",
          title: "A disputed payment went back to the payer",
          body: `The bank returned $${(notice.amountCents / 100).toFixed(2)}. The charge still shows as paid. If it is still owed, record a refund on it and add a new charge.`,
        });
      }
      return;
    }
    const opened = notice.state === "opened";
    const { data, error } = await service.from("payment_receipts")
      .update({ status: opened ? "disputed" : "cleared" })
      .eq("provider_payment_id", notice.paymentRef).eq("kind", "payment").eq("status", opened ? "cleared" : "disputed")
      .select("id, org_id, payment_id");
    if (error) throw error;
    const amount = notice.amountCents / 100;
    // Only the delivery that changed the receipt finds any here.
    for (const receipt of data ?? []) {
      await service.from("audit_logs").insert({
        org_id: receipt.org_id,
        action: opened ? "payment_disputed" : "payment_dispute_won",
        resource_type: "payments",
        resource_id: receipt.payment_id,
        metadata: { amount },
      });
      await tellTreasurer(service, String(receipt.org_id), {
        type: "payment_disputed",
        title: opened ? "A payment was disputed" : "A disputed payment was decided in your favor",
        body: opened
          ? `Someone asked their bank to take back a $${amount.toFixed(2)} payment. Answer in Stripe before the deadline.`
          : `The $${amount.toFixed(2)} payment stays with your chapter.`,
      });
    }
    return;
  }

  if (notice.type === "account") {
    const { data: org, error } = await service.from("organizations").select("id, settings").eq("stripe_account_id", notice.accountId).maybeSingle();
    if (error) throw error;
    if (!org) return;
    const settings = {
      ...((org.settings as object | null) ?? {}),
      stripe_connect: {
        charges_enabled: notice.chargesEnabled,
        details_submitted: notice.detailsSubmitted,
        synced_at: new Date().toISOString(),
        source: "webhook",
      },
    };
    const { error: saveError } = await service.from("organizations").update({ settings }).eq("id", org.id);
    if (saveError) throw saveError;
  }
}
