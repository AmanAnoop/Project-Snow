import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHARGE, createMoneyDb, moneyClient, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
let provider: PretendProvider;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/payments/provider", () => ({ getPaymentProvider: () => provider, loadPaymentProvider: async () => provider }));

import { openDuesCheckout } from "@/lib/payments/checkout";
import { comparePayments } from "@/lib/payments/compare";
import { PretendProvider } from "@/lib/payments/pretend";
import { settleCheckout } from "@/lib/payments/settle";
import { StripeTestProvider } from "@/lib/payments/stripe-test";
import { ProviderRefusedError } from "@/lib/payments/types";
import { POST as refund } from "@/app/api/payments/refund/route";
import { POST as createCharge } from "@/app/api/payments/route";
import { GET as mismatches } from "@/app/api/payments/mismatches/route";

const service = () => moneyClient(db) as unknown as SupabaseClient;
const charge = () => rows(db, "payments")[0];
const post = (body: object) => new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) });
async function open() {
  const r = await openDuesCheckout(service(), provider, { paymentId: CHARGE, returnPath: "/payments" });
  if (!r.ok) throw new Error(r.error);
  return r.checkoutId;
}
async function payByCard() {
  const id = await open();
  provider.pay(id);
  await settleCheckout(service(), provider, id);
  return id;
}

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  provider = new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("late fees on card payments", () => {
  beforeEach(() => Object.assign(charge(), { due_date: "2020-01-01", status: "overdue", late_fee: 5 }));

  it("are collected once, even when part is refunded and the charge is open again", async () => {
    await payByCard();
    expect(rows(db, "payment_checkouts")[0].amount_cents).toBe(10_500);
    await refund(post({ paymentId: CHARGE, stripeRefund: true, amount: 40 }));
    await open();
    expect(rows(db, "payment_checkouts")[1].amount_cents).toBe(4_000);
  });

  it("go back in full when nothing was owed by the time the page was paid", async () => {
    const id = await open();
    Object.assign(charge(), { paid_amount: 100, status: "paid" });
    provider.pay(id);
    await settleCheckout(service(), provider, id);
    expect(provider.refunds.map((r) => r.amountCents)).toEqual([10_500]);
    expect(charge().paid_amount).toBe(100);
  });

  it("go back with a full refund", async () => {
    await payByCard();
    await refund(post({ paymentId: CHARGE, stripeRefund: true }));
    expect(provider.refunds.map((r) => r.amountCents)).toEqual([10_500]);
    expect(charge().paid_amount).toBe(0);
    expect(await comparePayments(service(), provider, new Date(Date.now() + 3 * 3600_000))).toMatchObject({ found: 0 });
  });
});

describe("refunds", () => {
  it("a repeat of a finished partial refund does not refund again", async () => {
    await payByCard();
    const body = { paymentId: CHARGE, stripeRefund: true, amount: 30, requestKey: "88888888-8888-4888-8888-888888888888" };
    await refund(post(body));
    expect((await refund(post(body))).status).toBe(200);
    expect(provider.refunds).toHaveLength(1);
    expect(charge().paid_amount).toBe(70);
  });

  function stripeWith(refunds: Array<{ id: string; status: string; metadata: Record<string, string> }>, create: () => Promise<unknown>) {
    const calls = vi.fn(create);
    const stripe = {
      paymentIntents: { retrieve: async () => ({ transfer_data: { destination: "acct_alpha" }, application_fee_amount: 25 }) },
      refunds: { list: () => (async function* () { yield* refunds; })(), create: calls },
    };
    return { provider: new StripeTestProvider(stripe as unknown as Stripe), calls };
  }
  const ask = { paymentRef: "pi_1", amountCents: 100, key: "refund:r1" };

  it("finds a refund Stripe already made days ago instead of sending another", async () => {
    const { provider: p, calls } = stripeWith([{ id: "re_old", status: "succeeded", metadata: { refundKey: "refund:r1" } }], async () => ({ id: "re_new", status: "succeeded" }));
    expect(await p.refund(ask)).toEqual({ id: "re_old", status: "succeeded" });
    expect(calls).not.toHaveBeenCalled();
  });

  it("a clash with the same refund in flight is unknown, not a refusal", async () => {
    const clash = new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "in use", code: "idempotency_key_in_use", statusCode: 409 } as never);
    const { provider: p } = stripeWith([], async () => { throw clash; });
    await expect(p.refund(ask)).rejects.not.toBeInstanceOf(ProviderRefusedError);
    const no = new Stripe.errors.StripeInvalidRequestError({ type: "invalid_request_error", message: "no", statusCode: 400 } as never);
    await expect(stripeWith([], async () => { throw no; }).provider.refund(ask)).rejects.toBeInstanceOf(ProviderRefusedError);
  });
});

describe("charging members twice with one form", () => {
  it("refuses when the details changed, so nobody is told the wrong amount", async () => {
    const requestKey = "99999999-9999-4999-8999-999999999999";
    await createCharge(post({ title: "Fall dues", amount: 200, requestKey }));
    const changed = await createCharge(post({ title: "Fall dues", amount: 250, requestKey }));
    expect(changed.ok).toBe(false);
    expect((await changed.json()).error).toMatch(/\$200/);
  });
});

describe("the nightly comparison over time", () => {
  const night = () => comparePayments(service(), provider, new Date(Date.now() + 3 * 3600_000));
  const listed = async () => (await mismatches(new Request(`https://t.test/api?org_id=${ORG}`))).json();

  it("a second outside refund is a new difference", async () => {
    const id = await payByCard();
    await provider.refund({ paymentRef: provider.paymentRef(id), amountCents: 1000, key: "a" });
    await night();
    await provider.refund({ paymentRef: provider.paymentRef(id), amountCents: 1000, key: "b" });
    await night();
    expect(rows(db, "tasks")).toHaveLength(2);
    expect(await listed()).toHaveLength(1);
  });

  it("a fixed difference leaves the list", async () => {
    const id = await open();
    provider.pay(id);
    await night();
    expect(await listed()).toHaveLength(1);
    await settleCheckout(service(), provider, id);
    await night();
    expect(await listed()).toHaveLength(0);
  });
});
