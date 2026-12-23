import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHARGE, createMoneyDb, moneyClient, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
const told: Array<{ userId: string; type: string }> = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => moneyClient(db),
  createServiceClient: async () => moneyClient(db),
}));
vi.mock("@/lib/notifications", () => ({
  createNotification: async (_s: unknown, p: { userId: string; type: string }) => { told.push({ userId: p.userId, type: p.type }); return { error: null }; },
}));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
let provider: PretendProvider;
let notice: Record<string, unknown> = {};
vi.mock("@/lib/payments/provider", async (original) => ({
  ...(await original<typeof import("@/lib/payments/provider")>()),
  getPaymentProvider: () => provider,
  loadPaymentProvider: async () => provider,
}));
vi.mock("@/lib/payments/stripe-test", async (original) => ({
  ...(await original<typeof import("@/lib/payments/stripe-test")>()),
  readStripeNotice: (_b: string, sig: string) => { if (sig !== "good") throw new Error("bad"); return notice; },
}));

import { openDuesCheckout, openRehearsal, refundRehearsal } from "@/lib/payments/checkout";
import { PretendProvider } from "@/lib/payments/pretend";
import { settleCheckout } from "@/lib/payments/settle";
import { POST as webhook } from "@/app/api/stripe/webhook/route";
import { POST as payByCard } from "@/app/api/stripe/checkout/route";
import { POST as refund } from "@/app/api/payments/refund/route";
import { POST as logByHand } from "@/app/api/payments/manual/route";
import { POST as confirm } from "@/app/api/payments/confirm/route";

const service = () => moneyClient(db) as unknown as SupabaseClient;
const charge = () => rows(db, "payments")[0];
const post = (body: unknown) => new Request("https://t.test/api", { method: "POST", body: JSON.stringify(body), headers: { "stripe-signature": "good" } });
const send = (checkoutId: string, id = "evt_1") => { notice = { id, livemode: false, type: "checkout", checkoutId }; return webhook(post({})); };
const open = () => openDuesCheckout(service(), provider, { paymentId: CHARGE, returnPath: "/payments" });
async function openOk() {
  const r = await open();
  if (!r.ok) throw new Error(r.error);
  return r;
}

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  told.length = 0;
  provider = new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("recording a card payment", () => {
  it("two notices arriving at the same moment record one payment", async () => {
    const { checkoutId } = await openOk();
    provider.pay(checkoutId);
    const answers = await Promise.all([send(checkoutId, "evt_1"), send(checkoutId, "evt_2")]);
    expect(answers.map((a) => a.status)).toEqual([200, 200]);
    expect(charge()).toMatchObject({ paid_amount: 100, status: "paid" });
    expect(rows(db, "payment_receipts")).toHaveLength(1);
    expect(told.filter((t) => t.type === "payment_received")).toHaveLength(1);
  });

  it("the payer coming back records it when the notice is late, and the late notice adds nothing", async () => {
    const { checkoutId, ref } = await openOk();
    provider.pay(checkoutId);
    const back = await confirm(post({ checkoutRef: ref }));
    expect(await back.json()).toMatchObject({ status: "paid" });
    await send(checkoutId);
    expect(charge().paid_amount).toBe(100);
  });

  it("coming back without paying records nothing", async () => {
    const { ref } = await openOk();
    expect(await (await confirm(post({ checkoutRef: ref }))).json()).toMatchObject({ status: "open" });
    expect(charge().paid_amount).toBe(0);
  });

  it("someone else cannot check on this member's payment", async () => {
    const { ref } = await openOk();
    rows(db, "member_profiles")[0].user_id = "u-other";
    expect((await confirm(post({ checkoutRef: ref }))).status).toBe(404);
  });

  it("asks for the notice again when saving fails, then records it once", async () => {
    const { checkoutId } = await openOk();
    provider.pay(checkoutId);
    db.failOn.add("rpc.record_checkout_payment");
    expect((await send(checkoutId)).status).toBe(500);
    db.failOn.clear();
    expect((await send(checkoutId)).status).toBe(200);
    expect(charge().paid_amount).toBe(100);
  });

  it("refuses money that went to a different account", async () => {
    const { checkoutId } = await openOk();
    provider.pay(checkoutId, { destination: "acct_other" });
    expect((await send(checkoutId)).status).toBe(500);
    expect(charge().paid_amount).toBe(0);
  });

  it("ignores notices about real money and refuses forged ones", async () => {
    const { checkoutId } = await openOk();
    provider.pay(checkoutId);
    notice = { id: "evt_live", livemode: true, type: "checkout", checkoutId };
    expect(await (await webhook(post({}))).json()).toMatchObject({ ignored: true });
    expect((await webhook(new Request("https://t.test", { method: "POST", body: "{}", headers: { "stripe-signature": "bad" } }))).status).toBe(400);
    expect(charge().paid_amount).toBe(0);
  });

  it("still records a payment that was under way when card payments were turned off", async () => {
    const { checkoutId } = await openOk();
    provider.pay(checkoutId);
    db.tables.platform_settings = [];
    await send(checkoutId);
    expect(charge().paid_amount).toBe(100);
  });

  it("sends back what was paid beyond the balance, once", async () => {
    const { checkoutId } = await openOk();
    charge().paid_amount = 60;
    provider.pay(checkoutId);
    await send(checkoutId, "evt_1");
    await send(checkoutId, "evt_2");
    expect(charge().paid_amount).toBe(100);
    expect(provider.refunds.map((r) => r.amountCents)).toEqual([6000]);
  });
});

describe("bank payments", () => {
  it("stay processing until they clear, and block a second payment meanwhile", async () => {
    const { checkoutId } = await openOk();
    provider.startBankPayment(checkoutId);
    await send(checkoutId);
    expect(rows(db, "payment_checkouts")[0].status).toBe("processing");
    expect(charge().paid_amount).toBe(0);
    expect(await open()).toMatchObject({ ok: false, code: "processing" });
    provider.pay(checkoutId);
    await send(checkoutId, "evt_2");
    expect(charge()).toMatchObject({ paid_amount: 100, status: "paid" });
  });

  it("tell the member and the treasurer once when they fail", async () => {
    const { checkoutId } = await openOk();
    provider.startBankPayment(checkoutId);
    await send(checkoutId);
    provider.failBankPayment(checkoutId);
    await Promise.all([send(checkoutId, "evt_2"), send(checkoutId, "evt_3")]);
    expect(told).toEqual([{ userId: "u1", type: "payment_failed" }, { userId: "u-treasurer", type: "payment_failed" }]);
    expect(charge()).toMatchObject({ paid_amount: 0, status: "pending" });
  });
});

it("a disputed payment tells the treasurer once and marks the receipt", async () => {
  const { checkoutId } = await openOk();
  provider.pay(checkoutId);
  await send(checkoutId);
  told.length = 0;
  notice = { id: "evt_d", livemode: false, type: "dispute", state: "opened", paymentRef: provider.paymentRef(checkoutId), amountCents: 10_000 };
  await webhook(post({}));
  notice = { ...notice, id: "evt_d2" };
  await webhook(post({}));
  expect(told).toEqual([{ userId: "u-treasurer", type: "payment_disputed" }]);
  expect(rows(db, "payment_receipts")[0].status).toBe("disputed");
});

describe("opening a checkout page", () => {
  it("closes the first page when a second is opened", async () => {
    const first = await openOk();
    const second = await openOk();
    expect((await provider.getCheckout(first.checkoutId)).status).toBe("expired");
    expect((await provider.getCheckout(second.checkoutId)).status).toBe("open");
  });

  it("records the first page instead when it was already paid", async () => {
    const first = await openOk();
    provider.pay(first.checkoutId);
    expect(await open()).toMatchObject({ ok: false, code: "already_paid" });
    expect(charge().paid_amount).toBe(100);
  });

  it("two tabs at once get one page", async () => {
    const results = await Promise.all([open(), open()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("is refused while card payments are off", async () => {
    db.tables.org_payment_settings = [];
    const answer = await payByCard(post({ paymentId: CHARGE }));
    expect(answer.status).toBe(403);
    expect(rows(db, "payment_checkouts")).toHaveLength(0);
  });

  it("is refused for a waived or paid charge", async () => {
    charge().status = "waived";
    expect((await open()).ok).toBe(false);
    Object.assign(charge(), { status: "paid", paid_amount: 100 });
    expect((await open()).ok).toBe(false);
  });
});

describe("the $1 test", () => {
  const start = () => openRehearsal(service(), provider, { orgId: ORG, userId: "u-treasurer" });

  it("unlocks card payments only after a charge and a refund", async () => {
    rows(db, "org_payment_settings")[0].rehearsal_passed_at = null;
    expect((await open()).ok).toBe(false);
    const page = await start();
    if (!page.ok) throw new Error(page.error);
    expect((await provider.getCheckout(page.checkoutId)).amountCents).toBe(100);
    expect(await refundRehearsal(service(), provider, ORG)).toMatchObject({ ok: false });
    provider.pay(page.checkoutId);
    await settleCheckout(service(), provider, page.checkoutId);
    expect((await open()).ok).toBe(false);
    expect(await refundRehearsal(service(), provider, ORG)).toMatchObject({ ok: true });
    expect(provider.refunds.map((r) => r.amountCents)).toEqual([100]);
    expect((await open()).ok).toBe(true);
  });

  it("does not touch anyone's dues", async () => {
    const page = await start();
    if (!page.ok) throw new Error(page.error);
    provider.pay(page.checkoutId);
    await settleCheckout(service(), provider, page.checkoutId);
    expect(charge().paid_amount).toBe(0);
    expect(rows(db, "payment_receipts")).toHaveLength(0);
  });
});

describe("cash, checks and refunds", () => {
  const asTreasurer = () => { db.userId = "u-treasurer"; };
  const key = "55555555-5555-4555-8555-555555555555";

  it("a check logged with card payments off counts once, even when sent twice", async () => {
    asTreasurer();
    db.tables.org_payment_settings = [];
    const body = { orgId: ORG, paymentId: CHARGE, amount: 40, method: "check", requestKey: key };
    await Promise.all([logByHand(post(body)), logByHand(post(body))]);
    expect(charge()).toMatchObject({ paid_amount: 40, status: "partial" });
    expect(rows(db, "payment_receipts")).toHaveLength(1);
  });

  it("a member cannot log or refund a payment", async () => {
    expect((await logByHand(post({ orgId: ORG, paymentId: CHARGE, amount: 100, method: "cash" }))).status).toBe(403);
    expect((await refund(post({ orgId: ORG, paymentId: CHARGE }))).status).toBe(403);
    expect(charge().paid_amount).toBe(0);
  });

  it.each([0, -5, 0.001, "abc"])("refuses the amount %j", async (amount) => {
    asTreasurer();
    expect((await logByHand(post({ orgId: ORG, paymentId: CHARGE, amount, method: "cash" }))).status).toBe(400);
  });

  async function paidByCard() {
    const { checkoutId } = await openOk();
    provider.pay(checkoutId);
    await send(checkoutId);
    asTreasurer();
  }

  it("a double tap on refund sends the money back once", async () => {
    await paidByCard();
    await Promise.all([refund(post({ orgId: ORG, paymentId: CHARGE, stripeRefund: true })), refund(post({ orgId: ORG, paymentId: CHARGE, stripeRefund: true }))]);
    expect(provider.refunds).toHaveLength(1);
    expect(charge().paid_amount).toBe(0);
  });

  it("a refund whose answer was lost is finished by trying again, not sent twice", async () => {
    await paidByCard();
    provider.loseNextRefundAnswer = true;
    expect((await refund(post({ orgId: ORG, paymentId: CHARGE, stripeRefund: true }))).status).toBe(502);
    expect(charge().paid_amount).toBe(100);
    expect((await refund(post({ orgId: ORG, paymentId: CHARGE, stripeRefund: true }))).status).toBe(200);
    expect(provider.refunds).toHaveLength(1);
    expect(charge().paid_amount).toBe(0);
  });

  it("a refund the provider refuses changes nothing", async () => {
    await paidByCard();
    provider.refuseRefunds = true;
    expect((await refund(post({ orgId: ORG, paymentId: CHARGE, stripeRefund: true }))).status).toBe(502);
    expect(charge()).toMatchObject({ paid_amount: 100, status: "paid" });
    expect(rows(db, "payment_receipts").filter((r) => r.kind === "refund")[0].status).toBe("failed");
  });
});
