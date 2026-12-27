import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHARGE, createMoneyDb, moneyClient, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

// Stripe sends its notices in any order. These are signed like Stripe's own and
// go through the real webhook; the simulated provider holds the money.
let db: MoneyDb;
let provider: PretendProvider;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/integrations", () => ({ isStripeConfigured: () => true, warmIntegrationSecrets: async () => {} }));
vi.mock("@/lib/payments/provider", () => ({ getPaymentProvider: () => provider, loadPaymentProvider: async () => provider }));

import { openDuesCheckout } from "@/lib/payments/checkout";
import { comparePayments } from "@/lib/payments/compare";
import { PretendProvider } from "@/lib/payments/pretend";
import { POST as refund } from "@/app/api/payments/refund/route";
import { POST as webhook } from "@/app/api/stripe/webhook/route";

const SECRET = "whsec_placeholder";
const service = () => moneyClient(db) as unknown as SupabaseClient;
const charge = () => rows(db, "payments")[0];
const receipts = (kind: string) => rows(db, "payment_receipts").filter((r) => r.kind === kind);
const mismatches = () => rows(db, "payment_mismatches").map((m) => String(m.mismatch_key).split(":")[0]);
const compare = () => comparePayments(service(), provider, new Date(Date.now() + 3 * 3600_000));

let checkoutId: string;
async function notice(type: string, object: object) {
  const body = JSON.stringify({ id: `evt_${type}`, object: "event", livemode: false, type, data: { object } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET });
  return (await webhook(new Request("https://t.test/api/stripe/webhook", { method: "POST", body, headers: { "stripe-signature": signature } }))).status;
}
const paidNotice = () => notice("checkout.session.completed", { id: checkoutId });
const refundNotices = ["charge.refunded", "refund.created", "refund.updated", "charge.refund.updated"];
const refundNotice = (type = "charge.refunded") => notice(type, { id: "re_or_ch", payment_intent: provider.paymentRef(checkoutId), amount: 10000, amount_refunded: 10000, status: "succeeded" });
const askRefund = () => refund(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, paymentId: CHARGE, stripeRefund: true }) }));

beforeEach(async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", SECRET);
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  provider = new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
  const opened = await openDuesCheckout(service(), provider, { paymentId: CHARGE, returnPath: "/payments" });
  if (!opened.ok) throw new Error(opened.error);
  checkoutId = opened.checkoutId;
  provider.pay(checkoutId);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("a refund notice that arrives before the payment notice", () => {
  /** Someone refunded it in Stripe itself, before we heard about the payment. */
  const refundedInStripe = () => provider.refund({ paymentRef: provider.paymentRef(checkoutId), amountCents: 10000, key: "in-stripe" });

  it.each(refundNotices)("%s is accepted and changes no money", async (type) => {
    await refundedInStripe();
    expect(await refundNotice(type)).toBe(200);
    expect(charge()).toMatchObject({ paid_amount: 0, status: "pending" });
    expect(rows(db, "payment_receipts")).toHaveLength(0);
  });

  it("the payment is still recorded once, and the treasurer gets one task about the refund", async () => {
    await refundedInStripe();
    expect(await refundNotice()).toBe(200);
    expect(await paidNotice()).toBe(200);
    expect(await refundNotice()).toBe(200);
    expect(await paidNotice()).toBe(200);
    expect(receipts("payment")).toHaveLength(1);
    // Nothing says the money went back until someone has looked at it.
    expect(receipts("refund")).toHaveLength(0);
    expect(charge()).toMatchObject({ paid_amount: 100, status: "paid" });
    await compare();
    await compare();
    expect(mismatches()).toEqual(["refund"]);
    expect(rows(db, "tasks")).toHaveLength(1);
  });

  it("the payment notice alone still leads to that task, if the refund notice never comes", async () => {
    await refundedInStripe();
    await paidNotice();
    await compare();
    expect(mismatches()).toEqual(["refund"]);
  });

  it("a refund asked for here before the payment is recorded sends nothing back", async () => {
    expect((await askRefund()).status).toBeGreaterThanOrEqual(400);
    expect(provider.refunds).toHaveLength(0);
    await paidNotice();
    expect(charge()).toMatchObject({ paid_amount: 100, status: "paid" });
  });
});

describe("a refund made here", () => {
  it("is counted once, whichever notices come after it and however often", async () => {
    await paidNotice();
    expect((await askRefund()).status).toBe(200);
    for (const type of [...refundNotices, ...refundNotices]) expect(await refundNotice(type)).toBe(200);
    expect(await paidNotice()).toBe(200);
    expect(provider.refunds).toHaveLength(1);
    expect(receipts("refund")).toHaveLength(1);
    expect(charge()).toMatchObject({ paid_amount: 0, status: "refunded" });
    await compare();
    expect(mismatches()).toEqual([]);
  });

  it("a notice about it doesn't finish it while the provider still has it pending", async () => {
    await paidNotice();
    provider.holdRefunds = true;
    expect((await askRefund()).status).toBe(202);
    expect(await refundNotice()).toBe(200);
    expect(await paidNotice()).toBe(200);
    expect(charge()).toMatchObject({ paid_amount: 100, status: "paid" });
    expect(receipts("refund")).toEqual([expect.objectContaining({ status: "processing" })]);
  });
});
