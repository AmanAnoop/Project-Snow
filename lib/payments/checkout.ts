import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/api/errors";
import { computeCheckoutAmount, lateFeeDue, paymentItemTitle, timeZoneFromPayment, type PaymentCheckoutRow } from "@/lib/payment-checkout";
import { settleCheckout, type CheckoutRow } from "@/lib/payments/settle";
import { loadCardPaymentStatus } from "@/lib/payments/switch";
import { ProviderRefusedError, type PaymentProvider } from "@/lib/payments/types";

export type OpenedCheckout =
  | { ok: true; url: string; ref: string; checkoutId: string }
  | { ok: false; error: string; status: number; code: "not_ready" | "already_paid" | "processing" | "busy" | "not_found" | "failed" };

const no = (code: Exclude<OpenedCheckout, { ok: true }>["code"], error: string, status: number): OpenedCheckout => ({ ok: false, code, error, status });

const BUSY = "A payment page for this was just opened. Finish there, or wait a minute and try again.";
const PAYABLE = ["pending", "partial", "overdue", "failed"];
/** A page that never finished opening stops blocking after this long. */
const STUCK_AFTER_MS = 60_000;

interface Page {
  orgId: string;
  paymentId: string | null;
  purpose: "dues" | "rehearsal";
  accountId: string;
  amountCents: number;
  lateFeeCents: number;
  title: string;
  returnPath: string;
  email?: string;
  userId?: string | null;
  origin?: string;
}

/** The caller has already checked that this person may pay this charge. */
export async function openDuesCheckout(
  service: SupabaseClient,
  provider: PaymentProvider | null,
  input: { paymentId: string; returnPath: string; email?: string; userId?: string | null; origin?: string },
): Promise<OpenedCheckout> {
  const { data, error } = await service.from("payments")
    .select("*, payment_items(title), member_profiles(full_name, email), organizations(name, timezone)").eq("id", input.paymentId).maybeSingle();
  if (error) throw error;
  if (!data) return no("not_found", "We couldn't find that charge.", 404);
  const charge = data as PaymentCheckoutRow;
  const timeZone = timeZoneFromPayment(charge);

  const ready = await loadCardPaymentStatus(charge.org_id, { provider, verify: true });
  if (!provider || !ready.canPay || !ready.accountId) return no("not_ready", ready.reason ?? "Card payments are off.", 403);

  // One moment for both, so the total and the fee inside it can't fall on two sides of midnight.
  const now = new Date();
  const amountCents = Math.round(computeCheckoutAmount(charge, timeZone, now) * 100);
  if (amountCents <= 0 || charge.status === "paid") return no("already_paid", "This charge is already paid.", 400);
  if (!PAYABLE.includes(charge.status)) return no("not_ready", "This charge is closed, so there is nothing to pay.", 400);

  return openPage(service, provider, {
    ...input,
    orgId: charge.org_id,
    purpose: "dues",
    accountId: ready.accountId,
    amountCents,
    lateFeeCents: Math.round(lateFeeDue(charge, timeZone, now) * 100),
    title: paymentItemTitle(charge),
  });
}

async function openPage(service: SupabaseClient, provider: PaymentProvider, page: Page): Promise<OpenedCheckout> {
  // One page at a time, so two tabs (or a member and a parent) can't both pay.
  let active = service.from("payment_checkouts").select("id, checkout_id, created_at").in("status", ["creating", "open", "processing"]);
  active = page.paymentId ? active.eq("payment_id", page.paymentId) : active.eq("org_id", page.orgId).eq("purpose", "rehearsal");
  const { data: earlier, error: earlierError } = await active.maybeSingle();
  if (earlierError) throw earlierError;
  if (earlier?.checkout_id) {
    await provider.closeCheckout(earlier.checkout_id);
    const { status } = await settleCheckout(service, provider, earlier.checkout_id);
    if (status === "paid") return no("already_paid", "This was just paid. Refresh to see it.", 409);
    if (status === "processing") return no("processing", "A bank payment for this is still processing. It can take a few days to clear.", 409);
  } else if (earlier) {
    if (Date.now() - new Date(earlier.created_at).getTime() < STUCK_AFTER_MS) return no("busy", BUSY, 409);
    const { error } = await service.from("payment_checkouts").update({ status: "expired" }).eq("id", earlier.id).eq("status", "creating");
    if (error) throw error;
  }

  // Our record comes first. If anything after this fails, a payment on the
  // page can still be matched to its charge.
  const { data: row, error: insertError } = await service.from("payment_checkouts").insert({
    org_id: page.orgId, payment_id: page.paymentId, purpose: page.purpose, provider: provider.name, mode: provider.mode, account_id: page.accountId,
    amount_cents: page.amountCents, late_fee_cents: page.lateFeeCents, created_by: page.userId ?? null, status: "creating",
  }).select("id").single();
  if (insertError?.code === "23505") return no("busy", BUSY, 409);
  if (insertError) throw insertError;
  const ref = String(row!.id);

  let opened: { id: string; url: string };
  try {
    opened = await provider.createCheckout({ ref, ...page });
  } catch (err) {
    logError("payments.open", err);
    await service.from("payment_checkouts").update({ status: "expired" }).eq("id", ref);
    return no("failed", "The payment page didn't open. Nothing was charged. Try again.", 502);
  }

  const { error: saveError } = await service.from("payment_checkouts").update({ checkout_id: opened.id, status: "open" }).eq("id", ref);
  if (saveError) {
    await provider.closeCheckout(opened.id);
    throw saveError;
  }
  if (page.paymentId) {
    const { error } = await service.from("payments").update({ stripe_checkout_session_id: opened.id }).eq("id", page.paymentId);
    if (error) logError("payments.open", error);
  }
  return { ok: true, url: opened.url, ref, checkoutId: opened.id };
}

// ── The $1 test ─────────────────────────────────────────────

export async function openRehearsal(
  service: SupabaseClient,
  provider: PaymentProvider | null,
  input: { orgId: string; userId: string; returnPath?: string; origin?: string },
): Promise<OpenedCheckout> {
  const ready = await loadCardPaymentStatus(input.orgId, { provider, verify: true });
  if (!provider || provider.mode !== "test" || !ready.canRehearse || !ready.accountId) {
    return no("not_ready", ready.reason ?? "The $1 test only runs in test mode.", 403);
  }
  return openPage(service, provider, {
    orgId: input.orgId, paymentId: null, purpose: "rehearsal", accountId: ready.accountId, amountCents: 100, lateFeeCents: 0,
    title: "$1 test payment", returnPath: input.returnPath ?? "/payments", userId: input.userId, origin: input.origin,
  });
}

/** The latest $1 test for this chapter's current account. */
export async function latestRehearsal(service: SupabaseClient, orgId: string): Promise<(CheckoutRow & { provider_payment_id: string | null; refund_id: string | null; refunded_at: string | null }) | null> {
  const { data, error } = await service.from("payment_checkouts")
    .select("id, org_id, payment_id, purpose, mode, account_id, checkout_id, status, provider_payment_id, refund_id, refunded_at")
    .eq("org_id", orgId).eq("purpose", "rehearsal").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data as Awaited<ReturnType<typeof latestRehearsal>>;
}

/**
 * Second half of the $1 test. Card payments unlock only when the provider says
 * the refund succeeded. While it is pending, asking again checks the same one.
 */
export async function refundRehearsal(service: SupabaseClient, provider: PaymentProvider | null, orgId: string): Promise<{ ok: true } | { ok: false; pending?: boolean; error: string; status: number }> {
  const row = await latestRehearsal(service, orgId);
  const ready = await loadCardPaymentStatus(orgId, { provider, verify: true });
  if (!provider || !ready.canRehearse) return { ok: false, error: ready.reason ?? "Card payments are off.", status: 403 };
  if (!row || row.status !== "paid" || !row.provider_payment_id || row.account_id !== ready.accountId) {
    return { ok: false, error: "Pay the $1 first, then refund it.", status: 409 };
  }
  try {
    const refund = await provider.refund({ paymentRef: row.provider_payment_id, amountCents: 100, key: `rehearsal:${row.id}` });
    if (refund.status !== "succeeded") {
      // refund_id without refunded_at means on its way.
      const { error } = await service.from("payment_checkouts").update({ refund_id: refund.id }).eq("id", row.id);
      if (error) throw error;
      return { ok: false, pending: true, status: 202, error: "The $1 refund is on its way. Check again in a few minutes. It won't be sent twice." };
    }
    const now = new Date().toISOString();
    const saved = await service.from("payment_checkouts").update({ refund_id: refund.id, refunded_at: now }).eq("id", row.id);
    if (saved.error) throw saved.error;
    const passed = await service.from("org_payment_settings")
      .update({ rehearsal_account_id: row.account_id, rehearsal_passed_at: now, updated_at: now }).eq("org_id", orgId);
    if (passed.error) throw passed.error;
    return { ok: true };
  } catch (err) {
    logError("payments.rehearsal", err);
    const refused = err instanceof ProviderRefusedError;
    if (refused && row.refund_id) {
      const { error } = await service.from("payment_checkouts").update({ refund_id: null }).eq("id", row.id);
      if (error) logError("payments.rehearsal", error);
    }
    return { ok: false, status: 502, error: refused ? "Stripe refused the $1 refund, so the test hasn't passed. Try the refund again." : "We couldn't confirm the refund. Try again; it won't be sent twice." };
  }
}
