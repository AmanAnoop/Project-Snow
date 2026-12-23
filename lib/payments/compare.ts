import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { logError } from "@/lib/api/errors";
import type { CheckoutState, PaymentProvider } from "@/lib/payments/types";
import { fetchAllRows } from "@/lib/supabase/paging";

const DAY_MS = 86_400_000;
const LOOK_BACK_DAYS = 30;
/** Newer than this may still be on its way between the two sides. */
const SETTLE_MS = 3_600_000;

interface OurCheckout {
  id: string;
  org_id: string;
  purpose: string;
  account_id: string;
  checkout_id: string | null;
  provider_payment_id: string | null;
  amount_cents: number;
  status: string;
  excess_cents: number | null;
  excess_settled_at: string | null;
  refunded_at: string | null;
  created_at: string;
}

interface OurRefund {
  id: string;
  org_id: string;
  provider_payment_id: string | null;
  amount_cents: number;
  status: string;
  created_at: string;
}

interface Difference {
  orgId: string;
  key: string;
  detail: string;
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const isId = (v: unknown): v is string => z.string().uuid().safeParse(v).success;

/**
 * Compares the last 30 days with the provider. Every difference is written
 * down once and becomes one task for the treasurer. It never changes money,
 * a charge or a receipt: a person decides what is right.
 */
export async function comparePayments(service: SupabaseClient, provider: PaymentProvider, now = new Date()): Promise<{ checked: number; found: number; failed: number }> {
  const since = new Date(now.getTime() - LOOK_BACK_DAYS * DAY_MS);
  const settledBefore = new Date(now.getTime() - SETTLE_MS).toISOString();

  // One extra day from the provider, so a page made around the cutoff is on both sides.
  const [theirs, ours, refunds] = await Promise.all([
    provider.listCheckouts(new Date(since.getTime() - DAY_MS)),
    fetchAllRows<OurCheckout>(() => service.from("payment_checkouts")
      .select("id, org_id, purpose, account_id, checkout_id, provider_payment_id, amount_cents, status, excess_cents, excess_settled_at, refunded_at, created_at")
      .eq("mode", provider.mode).gte("created_at", since.toISOString())),
    fetchAllRows<OurRefund>(() => service.from("payment_receipts")
      .select("id, org_id, provider_payment_id, amount_cents, status, created_at")
      .eq("kind", "refund").eq("mode", provider.mode).gte("created_at", since.toISOString())),
  ]);
  if (ours.error) throw ours.error;
  if (refunds.error) throw refunds.error;

  const differences = findDifferences(theirs, ours.data, refunds.data, { since: since.toISOString(), settledBefore });
  let failed = 0;
  for (const d of differences) {
    const { error } = await service.rpc("report_payment_mismatch", { p_org: d.orgId, p_key: d.key, p_detail: d.detail });
    if (error) {
      failed += 1;
      logError("payments.compare", error);
    }
  }
  // Differences that were looked at again tonight and are gone.
  const looked = new Set([...ours.data.map((c) => c.id), ...refunds.data.map((r) => r.id), ...theirs.map((c) => c.id)]);
  const still = new Set(differences.map((d) => `${d.orgId} ${d.key}`));
  const open = await fetchAllRows<{ id: string; org_id: string; mismatch_key: string }>(() =>
    service.from("payment_mismatches").select("id, org_id, mismatch_key").is("resolved_at", null));
  if (open.error) throw open.error;
  for (const m of open.data) {
    if (still.has(`${m.org_id} ${m.mismatch_key}`) || !looked.has(m.mismatch_key.split(":")[1])) continue;
    const { error } = await service.from("payment_mismatches").update({ resolved_at: now.toISOString() }).eq("id", m.id);
    if (error) throw error;
  }
  return { checked: ours.data.length, found: differences.length, failed };
}

function findDifferences(
  theirs: CheckoutState[],
  ours: OurCheckout[],
  refunds: OurRefund[],
  window: { since: string; settledBefore: string },
): Difference[] {
  const found: Difference[] = [];
  const byId = new Map(theirs.map((c) => [c.id, c]));
  const byRef = new Map(theirs.filter((c) => c.ref).map((c) => [c.ref, c]));
  const known = new Set<string>();

  const refunded = new Map<string, number>();
  const waiting = new Set<string>();
  for (const r of refunds) {
    if (!r.provider_payment_id) continue;
    if (r.status === "cleared") refunded.set(r.provider_payment_id, (refunded.get(r.provider_payment_id) ?? 0) + Number(r.amount_cents));
    if (r.status !== "processing") continue;
    waiting.add(r.provider_payment_id);
    if (r.created_at < window.settledBefore) {
      found.push({ orgId: r.org_id, key: `refund_open:${r.id}`, detail: `A refund of ${dollars(Number(r.amount_cents))} was started but never confirmed. Open the charge and press Refund again to finish it.` });
    }
  }

  for (const row of ours) {
    const state = (row.checkout_id ? byId.get(row.checkout_id) : undefined) ?? byRef.get(row.id);
    if (state) known.add(state.id);
    if (row.created_at >= window.settledBefore) continue;
    const amount = dollars(row.amount_cents);
    const add = (kind: string, detail: string, amounts = "") => found.push({ orgId: row.org_id, key: `${kind}:${row.id}${amounts}`, detail });

    if (!state) {
      if (row.status === "paid" || row.status === "processing") add("missing", `We have a card payment of ${amount} that Stripe has no record of.`);
      continue;
    }
    if (state.status === "paid" && row.status !== "paid") {
      add("unrecorded", `Stripe took a payment of ${amount} that is not on the charge here yet.`);
      continue;
    }
    if (row.status === "paid" && state.status !== "paid") {
      add("not_paid", `We recorded a card payment of ${amount}, but Stripe does not show it as paid.`);
      continue;
    }
    if (row.status === "processing" && state.status === "failed") {
      add("failed", `A bank payment of ${amount} failed, but it still shows as processing here.`);
      continue;
    }
    if (row.status !== "paid") continue;

    if (state.amountCents !== row.amount_cents) add("amount", `We recorded ${amount}, but Stripe took ${dollars(state.amountCents)}.`);
    if (state.destination !== row.account_id) add("account", `A payment of ${amount} did not go to your chapter's own Stripe account.`);
    if (Number(row.excess_cents ?? 0) > 0 && !row.excess_settled_at) {
      add("overpaid", `${dollars(Number(row.excess_cents))} was paid beyond what was owed and still has to be sent back.`);
      continue;
    }
    const paymentRef = state.paymentRef ?? row.provider_payment_id ?? "";
    const ourRefunds = row.purpose === "rehearsal" ? (row.refunded_at ? row.amount_cents : 0) : refunded.get(paymentRef) ?? 0;
    if (!waiting.has(paymentRef) && state.refundedCents !== ourRefunds) {
      add("refund", `Stripe refunded ${dollars(state.refundedCents)} of a ${amount} payment, but we have ${dollars(ourRefunds)} refunded.`, `:${state.refundedCents}:${ourRefunds}`);
    }
  }

  for (const state of theirs) {
    // Donations keep their own records.
    if (known.has(state.id) || state.status !== "paid" || state.metadata.type === "philanthropy") continue;
    if (state.createdAt < window.since || state.createdAt >= window.settledBefore) continue;
    if (!isId(state.metadata.orgId)) {
      logError("payments.compare", new Error(`A paid checkout belongs to no chapter: ${state.id}`));
      continue;
    }
    found.push({ orgId: state.metadata.orgId, key: `unknown:${state.id}`, detail: `Stripe took a payment of ${dollars(state.amountCents)} that we have no record of.` });
  }
  return found;
}
