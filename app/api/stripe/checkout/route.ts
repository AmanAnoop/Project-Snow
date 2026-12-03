import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { createPaymentLink, stripe } from "@/lib/stripe";
import { computeCheckoutAmount, type PaymentCheckoutRow } from "@/lib/payment-checkout";
import { requirePlatformFeature } from "@/lib/platform-api-guard";
import { requireChapterStripeForCheckout } from "@/lib/stripe-connect-guard";

export async function POST(request: Request) {
  const blocked = await requirePlatformFeature("stripe_payments");
  if (blocked) return blocked;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { paymentId, email } = await request.json();

  const { data: payment, error } = await supabase
    .from("payments")
    .select("*, payment_items(title), member_profiles(full_name), organizations(name)")
    .eq("id", paymentId)
    .single();

  if (error || !payment) return NextResponse.json({ error: "Payment not found" }, { status: 404 });

  const amountDue = computeCheckoutAmount(payment as PaymentCheckoutRow);
  if (amountDue <= 0) {
    return NextResponse.json({ error: "This charge is already paid" }, { status: 400 });
  }
  const connect = await requireChapterStripeForCheckout(supabase, payment.org_id);
  if (!connect.ok) {
    return NextResponse.json({ error: connect.error, code: "stripe_connect_required" }, { status: 403 });
  }

  // One open Checkout session per charge: a second tab or a second click
  // must not be able to pay the same charge twice.
  if (payment.stripe_checkout_session_id) {
    try {
      const previous = await stripe.checkout.sessions.retrieve(String(payment.stripe_checkout_session_id));
      if (previous.status === "open") await stripe.checkout.sessions.expire(previous.id);
    } catch {
      /* already expired or completed */
    }
  }

  const session = await createPaymentLink({
    amount: amountDue,
    description: (payment.payment_items as Record<string, unknown>)?.title as string ?? "Dues payment",
    orgName: (payment.organizations as Record<string, unknown>)?.name as string ?? "Chapter",
    memberEmail: email,
    metadata: { paymentId, orgId: payment.org_id },
    connectedAccountId: connect.accountId,
  });

  // Save session ID to payment record
  const service = await createServiceClient();
  await service
    .from("payments")
    .update({ stripe_checkout_session_id: session.id })
    .eq("id", paymentId);

  return NextResponse.json({ url: session.url });
}
