import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/api/errors";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { memberUserId, tell, tellTreasurer } from "@/lib/payments/notify";
import type { CheckoutState, CheckoutStatus, PaymentProvider } from "@/lib/payments/types";

export interface CheckoutRow {
  id: string;
  org_id: string;
  payment_id: string | null;
  purpose: "dues" | "rehearsal";
  mode: string;
  account_id: string;
  checkout_id: string | null;
  status: string;
}

export interface Settled {
  status: CheckoutStatus | "unknown";
  /** True for the one call that recorded the money. */
  recorded: boolean;
  /** An overpayment still has to be sent back; ask again later. */
  refundPending: boolean;
}

/**
 * The only way a card or bank payment gets recorded. Both the provider's
 * notice and the payer coming back call this. It asks the provider what
 * really happened and hands a paid checkout to `record_checkout_payment`,
 * which counts it once however many calls arrive.
 *
 * Throws when something could not be read or saved, so the provider sends its
 * notice again.
 */
export async function settleCheckout(service: SupabaseClient, provider: PaymentProvider, checkoutId: string): Promise<Settled> {
  const state = await provider.getCheckout(checkoutId);
  if (state.metadata.type === "philanthropy") {
    if (state.status === "paid") await recordDonation(service, state);
    return { status: state.status, recorded: false, refundPending: false };
  }

  const row = await findCheckout(service, state);
  if (!row) return { status: "unknown", recorded: false, refundPending: false };

  if (state.status === "paid") return recordPaid(service, provider, row, state);
  await saveStatus(service, row, state);
  return { status: state.status, recorded: false, refundPending: false };
}

async function findCheckout(service: SupabaseClient, state: CheckoutState): Promise<CheckoutRow | null> {
  // Our own id first: it was saved before the page existed, so it is there
  // even if saving the provider's id failed.
  const query = service.from("payment_checkouts").select("id, org_id, payment_id, purpose, mode, account_id, checkout_id, status");
  const { data, error } = await (state.ref ? query.eq("id", state.ref) : query.eq("checkout_id", state.id)).maybeSingle();
  if (error) throw error;
  return data as CheckoutRow | null;
}

async function recordPaid(service: SupabaseClient, provider: PaymentProvider, row: CheckoutRow, state: CheckoutState): Promise<Settled> {
  if (row.mode !== provider.mode) throw new Error(`Checkout ${row.id} is not a ${provider.mode} payment`);
  if (state.destination !== row.account_id) throw new Error(`Checkout ${row.id} was paid into a different account`);

  const { data, error } = await service.rpc("record_checkout_payment", {
    p_checkout: row.id,
    p_checkout_id: state.id,
    p_provider_payment_id: state.paymentRef,
    p_amount_cents: state.amountCents,
    p_receipt_url: state.receiptUrl,
  });
  if (error) throw error;
  const result = data as { recorded: boolean; member_id?: string | null; excess_cents: number };

  const refundPending = result.excess_cents > 0 && !(await sendBackExcess(service, provider, row, state, result.excess_cents));
  if (result.recorded && row.purpose === "dues") {
    await tell(service, row.org_id, await memberUserId(service, result.member_id), {
      type: "payment_received",
      title: "Payment received",
      body: "Thanks! Your payment was recorded and your receipt is ready.",
    });
    void triggerBudgetSyncForOrg(row.org_id);
  }
  return { status: "paid", recorded: result.recorded, refundPending };
}

async function sendBackExcess(service: SupabaseClient, provider: PaymentProvider, row: CheckoutRow, state: CheckoutState, cents: number): Promise<boolean> {
  try {
    const refund = await provider.refund({ paymentRef: String(state.paymentRef), amountCents: cents, key: `overpay:${row.id}` });
    // Not sent back yet. The next notice, or "Check again", asks about the same refund.
    if (refund.status !== "succeeded") return false;
    const { error } = await service.rpc("settle_checkout_excess", { p_checkout: row.id, p_refund_id: refund.id });
    if (error) throw error;
    return true;
  } catch (err) {
    // The dues are recorded. The provider's next notice tries again, and the
    // nightly check raises a task if it never works.
    logError("payments.overpayment", err);
    return false;
  }
}

const MAY_BECOME: Partial<Record<CheckoutStatus, string[]>> = {
  processing: ["creating", "open", "expired"],
  failed: ["creating", "open", "processing", "expired"],
  expired: ["creating", "open"],
};

async function saveStatus(service: SupabaseClient, row: CheckoutRow, state: CheckoutState): Promise<void> {
  const from = MAY_BECOME[state.status];
  if (!from) return;
  if (state.status === "processing" && row.payment_id) {
    // Money is on its way here, so any other page for this charge is over.
    const { error } = await service.from("payment_checkouts").update({ status: "expired" })
      .eq("payment_id", row.payment_id).neq("id", row.id).in("status", ["creating", "open"]);
    if (error) throw error;
  }
  const { data, error } = await service.from("payment_checkouts")
    .update({ status: state.status, checkout_id: state.id, updated_at: new Date().toISOString() })
    .eq("id", row.id).in("status", from).select("id");
  if (error) throw error;
  // Only the call that made the change tells people.
  if (state.status !== "failed" || !data?.length || !row.payment_id) return;

  const { data: charge } = await service.from("payments").select("member_id").eq("id", row.payment_id).maybeSingle();
  await tell(service, row.org_id, await memberUserId(service, charge?.member_id), {
    type: "payment_failed",
    title: "Bank payment failed",
    body: "Your bank payment did not go through, so the charge is still open. Please try again.",
  });
  await tellTreasurer(service, row.org_id, {
    type: "payment_failed",
    title: "A bank payment failed",
    body: "A member's bank payment did not go through. The charge is still open.",
  });
}

/**
 * The money must be in the account this page was opened for. The database
 * then checks that the account and the campaign are this chapter's, and saves
 * the gift, the campaign's total and the log together, once per payment. The
 * switch is not asked: a gift already paid is recorded even if card payments
 * were turned off since.
 */
async function recordDonation(service: SupabaseClient, state: CheckoutState): Promise<void> {
  const { campaignId, orgId } = state.metadata;
  if (!campaignId || !orgId || state.amountCents <= 0) return;
  if (!state.destination || state.destination !== state.metadata.stripeDestination) {
    throw new Error(`Donation ${state.id} was paid into a different account`);
  }
  const { data, error } = await service.rpc("record_card_donation", {
    p_org: orgId,
    p_campaign: campaignId,
    p_account: state.destination,
    p_checkout_id: state.id,
    p_payment_ref: state.paymentRef,
    p_amount_cents: state.amountCents,
    p_donor_name: state.metadata.donorName || null,
    p_donor_email: state.metadata.donorEmail || null,
    p_message: state.metadata.message || null,
    p_anonymous: state.metadata.isAnonymous === "true",
  });
  if (error) throw error;
  if ((data as { recorded: boolean }).recorded) void triggerBudgetSyncForOrg(orgId);
}
