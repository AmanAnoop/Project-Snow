import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { constructWebhookEvent } from "@/lib/stripe";
import { stripe } from "@/lib/stripe";
import { warmIntegrationSecrets } from "@/lib/integrations";
import { createServiceClient } from "@/lib/supabase/server";
import { createNotification } from "@/lib/notifications";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { claimStripeWebhookEvent, releaseStripeWebhookEvent } from "@/lib/stripe-webhook-idempotency";
import { overpaymentExcess } from "@/lib/payment-checkout";
import { notifyOrgOfficers } from "@/lib/notifications";
import { recordStripeFinanceTransaction } from "@/lib/finance-stripe-tx";

function getUserIdFromMemberProfiles(mp: unknown): string | null {
  if (!mp) return null;
  if (Array.isArray(mp)) {
    const first = mp[0] as Record<string, unknown> | undefined;
    const uid = first?.user_id;
    return typeof uid === "string" ? uid : null;
  }
  const obj = mp as Record<string, unknown>;
  const uid = obj.user_id;
  return typeof uid === "string" ? uid : null;
}

export async function POST(request: Request) {
  await warmIntegrationSecrets();
  const body = await request.text();
  const headerList = await headers();
  const sig = headerList.get("stripe-signature");

  if (!sig) return NextResponse.json({ error: "No signature" }, { status: 400 });

  let event;
  try {
    event = await constructWebhookEvent(body, sig);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Webhook error";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const supabase = await createServiceClient();

  try {
    if ((await claimStripeWebhookEvent(supabase, event.id)) === "duplicate") {
      return NextResponse.json({ received: true, duplicate: true });
    }
  } catch (err) {
    console.error("[stripe:webhook] claim failed", event.id, err);
    return NextResponse.json({ error: "Could not record event" }, { status: 500 });
  }

  try {
    await handleStripeEvent(supabase, event);
  } catch (err) {
    // Nothing is lost: release the claim and let Stripe deliver it again.
    console.error("[stripe:webhook] processing failed", event.id, event.type, err);
    await releaseStripeWebhookEvent(supabase, event.id);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>;
type StripeEvent = Awaited<ReturnType<typeof constructWebhookEvent>>;

async function handleStripeEvent(supabase: ServiceClient, event: StripeEvent): Promise<void> {
  // Card payments complete with payment_status "paid". Bank debits complete
  // as "unpaid" and are only good once async_payment_succeeded arrives.
  const isCheckoutEvent =
    event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded";
  const fundsCleared =
    isCheckoutEvent
    && (event.type === "checkout.session.async_payment_succeeded" || event.data.object.payment_status === "paid");

  if (event.type === "checkout.session.async_payment_failed") {
    const session = event.data.object;
    const paymentId = session.metadata?.paymentId;
    if (paymentId) {
      const { data: failed } = await supabase
        .from("payments")
        .select("id, org_id, member_profiles(user_id, full_name)")
        .eq("id", paymentId)
        .maybeSingle();
      const failUserId = getUserIdFromMemberProfiles((failed as unknown as { member_profiles?: unknown } | null)?.member_profiles);
      if (failed && failUserId) {
        await createNotification(supabase, {
          userId: failUserId,
          orgId: failed.org_id,
          type: "payment_failed",
          title: "Bank payment failed",
          body: "Your bank payment did not go through, so the charge is still open. Please try again.",
          link: "/payments",
          sendPush: true,
        });
      }
    }
  }

  if (isCheckoutEvent && fundsCleared) {
    const session = event.data.object;
    const paymentId = session.metadata?.paymentId;

    if (paymentId) {
      let receiptUrl: string | null = null;
      try {
        if (session.payment_intent) {
          const charges = await stripe.charges.list({ payment_intent: String(session.payment_intent), limit: 1 });
          const charge = charges.data?.[0];
          receiptUrl = (charge as unknown as { receipt_url?: string | null })?.receipt_url ?? null;
        }
      } catch {
        /* non-fatal */
      }

      const { data: existingPayment, error: loadErr } = await supabase
        .from("payments")
        .select("amount, paid_amount, late_fee, stripe_payment_intent_id")
        .eq("id", paymentId)
        .maybeSingle();
      if (loadErr) throw new Error(`load payment ${paymentId}: ${loadErr.message}`);

      // A retried delivery of an event whose credit already landed must not
      // credit the same Stripe payment a second time.
      if (
        existingPayment?.stripe_payment_intent_id
        && session.payment_intent
        && existingPayment.stripe_payment_intent_id === String(session.payment_intent)
      ) {
        return;
      }

      const sessionPaid = (session.amount_total ?? 0) / 100;
      const priorPaid = Number(existingPayment?.paid_amount ?? 0);
      const totalDue = Number(existingPayment?.amount ?? sessionPaid);
      const newPaid = priorPaid + sessionPaid;
      const fullyPaid = newPaid >= totalDue;

      const { data: updatedPayment, error: updateErr } = await supabase
        .from("payments")
        .update({
          status: fullyPaid ? "paid" : "partial",
          paid_amount: Math.min(newPaid, totalDue),
          paid_at: fullyPaid ? new Date().toISOString() : undefined,
          stripe_payment_intent_id: session.payment_intent as string,
          receipt_url: receiptUrl,
        })
        .eq("id", paymentId)
        .select("id, org_id, member_id, member_profiles(user_id, full_name)")
        .maybeSingle();
      if (updateErr) throw new Error(`credit payment ${paymentId}: ${updateErr.message}`);

      // Paid more than was owed (for example a member and a parent both
      // paying): send the excess back instead of silently keeping it. Only a
      // late fee that this session actually charged is kept.
      const excess = overpaymentExcess({
        amountDue: totalDue,
        priorPaid,
        sessionPaid,
        lateFeeCharged: Number(session.metadata?.lateFee ?? 0),
      });
      if (existingPayment && excess > 0 && session.payment_intent) {
        try {
          const intentId = String(session.payment_intent);
          const intent = await stripe.paymentIntents.retrieve(intentId);
          const hasTransfer = Boolean(intent.transfer_data?.destination);
          await stripe.refunds.create(
            {
              payment_intent: intentId,
              amount: Math.round(excess * 100),
              ...(hasTransfer ? { reverse_transfer: true } : {}),
              ...(hasTransfer && Number(intent.application_fee_amount ?? 0) > 0 ? { refund_application_fee: true } : {}),
              metadata: { paymentId, reason: "overpayment" },
            },
            { idempotencyKey: `overpay:${event.id}` },
          );
          await supabase.from("audit_logs").insert({
            org_id: session.metadata?.orgId,
            action: "payment_overpayment_refunded",
            resource_type: "payments",
            resource_id: paymentId,
            metadata: { excess, session_id: session.id },
          });
        } catch (refundErr) {
          console.error("[stripe:webhook] overpayment refund failed", paymentId, refundErr);
          await supabase.from("audit_logs").insert({
            org_id: session.metadata?.orgId,
            action: "payment_overpayment_needs_refund",
            resource_type: "payments",
            resource_id: paymentId,
            metadata: { excess, session_id: session.id },
          });
        }
      }

      if (updatedPayment) {
        const mp = (updatedPayment as unknown as { member_profiles?: unknown }).member_profiles;
        const payUserId = getUserIdFromMemberProfiles(mp);
        if (payUserId) {
          await createNotification(supabase, {
            userId: payUserId,
            orgId: updatedPayment.org_id,
            type: "payment_received",
            title: "Payment received",
            body: receiptUrl ? "Thanks! Your receipt is available." : "Thanks! Your payment was recorded.",
            link: "/payments",
          });
        }
        const payRow = updatedPayment as { id: string; org_id: string; member_id?: string };
        await recordStripeFinanceTransaction(supabase, {
          orgId: payRow.org_id,
          paymentId: payRow.id,
          memberId: payRow.member_id ?? null,
          amount: sessionPaid,
          description: "Dues payment",
          paymentIntentId: session.payment_intent ? String(session.payment_intent) : null,
        });
      }

      await supabase.from("audit_logs").insert({
        org_id: session.metadata?.orgId,
        action: "payment_received",
        resource_type: "payments",
        resource_id: paymentId,
        metadata: { amount: session.amount_total, session_id: session.id },
      });

      if (updatedPayment?.org_id) {
        void triggerBudgetSyncForOrg(updatedPayment.org_id);
      }
    }

    if (session.metadata?.type === "philanthropy" && session.metadata?.campaignId) {
      const campaignId = session.metadata.campaignId;
      const orgId = session.metadata.orgId;
      const paymentIntentId = session.payment_intent ? String(session.payment_intent) : session.id;
      const donationAmount = (session.amount_total ?? 0) / 100;

      if (donationAmount > 0) {
        const { data: existing } = await supabase
          .from("donations")
          .select("id")
          .eq("stripe_payment_intent_id", paymentIntentId)
          .maybeSingle();

        if (!existing) {
          const isAnonymous = session.metadata.isAnonymous === "true";
          const { error: donationErr } = await supabase.from("donations").insert({
            campaign_id: campaignId,
            org_id: orgId,
            donor_name: session.metadata.donorName ?? "Guest",
            donor_email: session.metadata.donorEmail || null,
            amount: donationAmount,
            message: session.metadata.message || null,
            is_anonymous: isAnonymous,
            stripe_payment_intent_id: paymentIntentId,
          });
          // Throwing makes Stripe deliver the event again; the donor has paid.
          if (donationErr) throw new Error(`record donation for ${campaignId}: ${donationErr.message}`);
        }

        // The total is recomputed from the donation rows every time, so a
        // retry after a half-finished run repairs it instead of skipping it.
        const { data: allDonations, error: sumErr } = await supabase
          .from("donations")
          .select("amount")
          .eq("campaign_id", campaignId);
        if (sumErr) throw new Error(`total donations for ${campaignId}: ${sumErr.message}`);
        const raised = Math.round((allDonations ?? []).reduce((t, d) => t + Number(d.amount ?? 0), 0) * 100) / 100;
        const { error: raisedErr } = await supabase
          .from("philanthropy_campaigns")
          .update({ raised_amount: raised })
          .eq("id", campaignId);
        if (raisedErr) throw new Error(`update campaign total ${campaignId}: ${raisedErr.message}`);

        if (!existing) {
          await supabase.from("audit_logs").insert({
            org_id: orgId,
            action: "donation_received",
            resource_type: "philanthropy_campaigns",
            resource_id: campaignId,
            metadata: { amount: donationAmount, session_id: session.id, stripe: true },
          });

          if (orgId) void triggerBudgetSyncForOrg(orgId);
        }
      }
    }
  }

  // A cardholder disputed a charge with their bank. The money is pulled
  // back from the platform, so the chapter's officers need to know now.
  if (event.type === "charge.dispute.created") {
    const dispute = event.data.object;
    const intentId = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;
    if (intentId) {
      const { data: disputed, error: disputeLoadErr } = await supabase
        .from("payments")
        .select("id, org_id")
        .eq("stripe_payment_intent_id", intentId)
        .maybeSingle();
      if (disputeLoadErr) throw new Error(`load disputed payment ${intentId}: ${disputeLoadErr.message}`);
      if (disputed) {
        const amount = (dispute.amount / 100).toFixed(2);
        const { error: disputeLogErr } = await supabase.from("audit_logs").insert({
          org_id: disputed.org_id,
          action: "payment_disputed",
          resource_type: "payments",
          resource_id: disputed.id,
          metadata: { dispute_id: dispute.id, amount: dispute.amount / 100, reason: dispute.reason, status: dispute.status },
        });
        if (disputeLogErr) throw new Error(`log dispute ${dispute.id}: ${disputeLogErr.message}`);
        await notifyOrgOfficers(supabase, disputed.org_id, {
          type: "payment_disputed",
          title: "A payment was disputed",
          body: "A cardholder disputed a payment of " + amount + " USD with their bank. Respond in Stripe before the deadline.",
          link: "/payments",
        });
      }
    }
  }

  if (event.type === "payment_intent.succeeded") {
    const intent = event.data.object;
    const paymentId = intent.metadata?.paymentId;
    if (paymentId) {
      const sessionPaid = (intent.amount_received ?? intent.amount ?? 0) / 100;
      const { data: existingPayment, error: intentLoadErr } = await supabase
        .from("payments")
        .select("amount, paid_amount, org_id, member_id, stripe_payment_intent_id")
        .eq("id", paymentId)
        .maybeSingle();
      if (intentLoadErr) throw new Error(`load payment ${paymentId}: ${intentLoadErr.message}`);
      if (existingPayment?.stripe_payment_intent_id === intent.id) return;

      const priorPaid = Number(existingPayment?.paid_amount ?? 0);
      const totalDue = Number(existingPayment?.amount ?? sessionPaid);
      const newPaid = priorPaid + sessionPaid;
      const fullyPaid = newPaid >= totalDue;

      const { error: intentUpdateErr } = await supabase.from("payments").update({
        status: fullyPaid ? "paid" : "partial",
        paid_amount: Math.min(newPaid, totalDue),
        paid_at: fullyPaid ? new Date().toISOString() : undefined,
        stripe_payment_intent_id: intent.id,
      }).eq("id", paymentId);
      if (intentUpdateErr) throw new Error(`credit payment ${paymentId}: ${intentUpdateErr.message}`);

      if (existingPayment?.org_id) {
        await recordStripeFinanceTransaction(supabase, {
          orgId: existingPayment.org_id,
          paymentId,
          memberId: existingPayment.member_id,
          amount: sessionPaid,
          description: "Dues payment",
          paymentIntentId: intent.id,
        });
        void triggerBudgetSyncForOrg(existingPayment.org_id);
      }
    }
  }

  if (event.type === "payment_intent.payment_failed") {
    const intent = event.data.object;
    const { data: payment } = await supabase
      .from("payments")
      .select("id")
      .eq("stripe_payment_intent_id", intent.id)
      .single();

    if (payment) {
      const { data: updated } = await supabase
        .from("payments")
        .update({ status: "failed" })
        .eq("id", payment.id)
        .select("id, org_id, member_profiles(user_id, full_name)")
        .single();

      if (updated?.org_id) {
        await recordStripeFinanceTransaction(supabase, {
          orgId: updated.org_id,
          paymentId: payment.id,
          amount: 0,
          description: "Payment failed",
          paymentIntentId: intent.id,
          status: "failed",
        });
      }

      if (updated) {
        const mp2 = (updated as unknown as { member_profiles?: unknown }).member_profiles;
        const failUserId = getUserIdFromMemberProfiles(mp2);
        if (failUserId) {
          await createNotification(supabase, {
            userId: failUserId,
            orgId: updated.org_id,
            type: "payment_failed",
            title: "Payment failed",
            body: "Your recent payment attempt failed. Please try again or contact your treasurer.",
            link: "/payments",
            sendPush: true,
          });
        }
      }
    }
  }

  if (event.type === "account.updated") {
    const account = event.data.object;
    const accountId = account.id;
    const { data: orgs } = await supabase
      .from("organizations")
      .select("id, settings")
      .eq("stripe_account_id", accountId)
      .limit(1);

    const org = orgs?.[0];
    if (org) {
      const settings = {
        ...(org.settings as object ?? {}),
        stripe_connect: {
          charges_enabled: account.charges_enabled,
          details_submitted: account.details_submitted,
          synced_at: new Date().toISOString(),
          source: "webhook",
        },
      };
      await supabase.from("organizations").update({ settings }).eq("id", org.id);
    }
  }
}