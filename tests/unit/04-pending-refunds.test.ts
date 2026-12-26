import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHARGE, createMoneyDb, moneyClient, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

// A refund the provider has accepted is not money returned. Until it says so,
// the charge, the receipt and the $1 test must all stay as they are.
let db: MoneyDb;
let provider: PretendProvider;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/payments/provider", () => ({ getPaymentProvider: () => provider, loadPaymentProvider: async () => provider }));

import { openDuesCheckout, openRehearsal } from "@/lib/payments/checkout";
import { PretendProvider } from "@/lib/payments/pretend";
import { settleCheckout } from "@/lib/payments/settle";
import { StripeTestProvider } from "@/lib/payments/stripe-test";
import { ProviderRefusedError } from "@/lib/payments/types";
import { POST as refund } from "@/app/api/payments/refund/route";
import { POST as rehearsal } from "@/app/api/payments/rehearsal/route";
import { GET as cardStatus } from "@/app/api/payments/status/route";

const service = () => moneyClient(db) as unknown as SupabaseClient;
const charge = () => rows(db, "payments")[0];
const post = (body: object) => new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) });

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  provider = new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("what Stripe says about a refund", () => {
  const KEY = "refund:r1";
  const ask = { paymentRef: "pi_1", amountCents: 100, key: KEY };
  type Made = { id: string; status: string | null; metadata?: Record<string, string> };
  function stripeWith(earlier: Array<string | null>, answer: Made = { id: "re_new", status: "succeeded" }) {
    const create = vi.fn(async (_params: unknown, _options: { idempotencyKey: string }) => answer);
    const list = earlier.map((status, i) => ({ id: `re_${i}`, status, metadata: { refundKey: KEY } }));
    const stripe = {
      paymentIntents: { retrieve: async () => ({ transfer_data: { destination: "acct_alpha" }, application_fee_amount: 1 }) },
      refunds: { list: () => (async function* () { yield { id: "re_other", status: "succeeded", metadata: {} }; yield* list; })(), create },
    };
    return { stripe: new StripeTestProvider(stripe as unknown as Stripe), create };
  }

  it.each(["pending", "requires_action", null, "something_new"])("a new refund that is %j is pending", async (status) => {
    expect(await stripeWith([], { id: "re_new", status }).stripe.refund(ask)).toEqual({ id: "re_new", status: "pending" });
  });

  it.each(["pending", "requires_action", null])("an earlier refund that is %j is pending, and no other is sent", async (status) => {
    const { stripe, create } = stripeWith([status]);
    expect(await stripe.refund(ask)).toEqual({ id: "re_0", status: "pending" });
    expect(create).not.toHaveBeenCalled();
  });

  it("only a succeeded refund has succeeded", async () => {
    expect(await stripeWith([]).stripe.refund(ask)).toEqual({ id: "re_new", status: "succeeded" });
    const { stripe, create } = stripeWith(["failed", "succeeded"]);
    expect(await stripe.refund(ask)).toEqual({ id: "re_1", status: "succeeded" });
    expect(create).not.toHaveBeenCalled();
  });

  it.each(["failed", "canceled"])("a new refund that %s is a refusal", async (status) => {
    await expect(stripeWith([], { id: "re_new", status }).stripe.refund(ask)).rejects.toBeInstanceOf(ProviderRefusedError);
  });

  it("after a failed one, the next try has its own key, so Stripe does not repeat its old answer", async () => {
    const first = stripeWith([]);
    await first.stripe.refund(ask);
    const again = stripeWith(["failed"]);
    await again.stripe.refund(ask);
    const keys = [first, again].map((s) => s.create.mock.calls[0][1].idempotencyKey);
    expect(keys[0]).toBe(KEY);
    expect(keys[1]).not.toBe(KEY);
  });
});

describe("refunding a dues payment", () => {
  const ask = (extra: object = {}) => refund(post({ paymentId: CHARGE, stripeRefund: true, ...extra }));
  const receipt = () => rows(db, "payment_receipts").find((r) => r.kind === "refund")!;
  beforeEach(async () => {
    const opened = await openDuesCheckout(service(), provider, { paymentId: CHARGE, returnPath: "/payments" });
    if (!opened.ok) throw new Error(opened.error);
    provider.pay(opened.checkoutId);
    await settleCheckout(service(), provider, opened.checkoutId);
    provider.holdRefunds = true;
  });

  it("changes nothing while the refund is pending, and says so", async () => {
    const res = await ask();
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body).toMatchObject({ pending: true });
    expect(body.success).toBeUndefined();
    expect(body.refunded).toBeUndefined();
    expect(charge()).toMatchObject({ paid_amount: 100, status: "paid" });
    expect(receipt().status).toBe("processing");
  });

  it("asking again while pending sends nothing more, even from a new form", async () => {
    await ask({ requestKey: "88888888-8888-4888-8888-888888888881" });
    expect((await ask({ requestKey: "88888888-8888-4888-8888-888888888882" })).status).toBe(202);
    expect(provider.refunds).toHaveLength(1);
    expect(rows(db, "payment_receipts").filter((r) => r.kind === "refund")).toHaveLength(1);
    expect(charge().paid_amount).toBe(100);
  });

  it("is recorded once the provider confirms it", async () => {
    await ask();
    provider.settleRefunds("succeeded");
    const res = await ask();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, refunded: 100 });
    expect(provider.refunds).toHaveLength(1);
    expect(charge()).toMatchObject({ paid_amount: 0, status: "refunded" });
    expect(receipt().status).toBe("cleared");
  });

  it("can be sent again when the pending one failed", async () => {
    await ask();
    provider.settleRefunds("failed");
    expect(charge().paid_amount).toBe(100);
    provider.holdRefunds = false;
    expect((await ask()).status).toBe(200);
    expect(provider.refunds.map((r) => r.status)).toEqual(["failed", "succeeded"]);
    expect(charge().paid_amount).toBe(0);
  });
});

describe("sending back an overpayment", () => {
  it("is not recorded as sent until it is confirmed", async () => {
    const opened = await openDuesCheckout(service(), provider, { paymentId: CHARGE, returnPath: "/payments" });
    if (!opened.ok) throw new Error(opened.error);
    Object.assign(charge(), { paid_amount: 100, status: "paid" });
    provider.pay(opened.checkoutId);
    provider.holdRefunds = true;
    const settle = () => settleCheckout(service(), provider, opened.checkoutId);
    const sentBack = () => rows(db, "payment_receipts").filter((r) => r.kind === "refund").length;

    expect(await settle()).toMatchObject({ refundPending: true });
    expect(await settle()).toMatchObject({ refundPending: true });
    expect(rows(db, "payment_checkouts")[0].excess_settled_at ?? null).toBeNull();
    expect(sentBack()).toBe(0);

    provider.settleRefunds("succeeded");
    expect(await settle()).toMatchObject({ refundPending: false });
    expect(sentBack()).toBe(1);
    expect(provider.refunds).toHaveLength(1);
  });
});

describe("the $1 test", () => {
  const settings = () => rows(db, "org_payment_settings")[0];
  const sendRefund = () => rehearsal(post({ action: "refund" }));
  const status = async () => (await cardStatus(new Request(`https://t.test/api?org_id=${ORG}`))).json();
  const passes = () => rows(db, "audit_logs").filter((a) => a.action === "payment_test_passed").length;
  beforeEach(async () => {
    Object.assign(settings(), { rehearsal_account_id: null, rehearsal_passed_at: null });
    const opened = await openRehearsal(service(), provider, { orgId: ORG, userId: "u-treasurer" });
    if (!opened.ok) throw new Error(opened.error);
    provider.pay(opened.checkoutId);
    await settleCheckout(service(), provider, opened.checkoutId);
    provider.holdRefunds = true;
  });

  it("does not pass while its refund is pending", async () => {
    const res = await sendRefund();
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ passed: false, pending: true });
    expect(settings().rehearsal_passed_at).toBeNull();
    expect(rows(db, "payment_checkouts")[0].refunded_at ?? null).toBeNull();
    expect(passes()).toBe(0);
    expect(await status()).toMatchObject({ canPay: false, rehearsalPassed: false, rehearsal: { refunded: false, refundPending: true } });
  });

  it("passes when the same refund is confirmed, without sending another", async () => {
    await sendRefund();
    await sendRefund();
    provider.settleRefunds("succeeded");
    expect((await sendRefund()).status).toBe(200);
    expect(provider.refunds).toHaveLength(1);
    expect(settings().rehearsal_passed_at).toBeTruthy();
    expect(passes()).toBe(1);
    expect(await status()).toMatchObject({ canPay: true, rehearsal: { refunded: true, refundPending: false } });
  });

  it("does not pass when the pending refund fails, and can be tried again", async () => {
    await sendRefund();
    provider.settleRefunds("failed");
    provider.refuseRefunds = true;
    expect((await sendRefund()).status).toBe(502);
    expect(settings().rehearsal_passed_at).toBeNull();
    provider.refuseRefunds = false;
    provider.holdRefunds = false;
    expect((await sendRefund()).status).toBe(200);
    expect(settings().rehearsal_passed_at).toBeTruthy();
  });
});
