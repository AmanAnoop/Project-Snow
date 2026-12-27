import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHARGE, createMoneyDb, moneyClient, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
let provider: PretendProvider;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => moneyClient(db),
  createServiceClient: async () => moneyClient(db),
}));
// The job makes its own connection.
vi.mock("@supabase/supabase-js", () => ({ createClient: () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/payments/provider", () => ({ getPaymentProvider: () => provider, loadPaymentProvider: async () => provider }));

import { openDuesCheckout } from "@/lib/payments/checkout";
import { comparePayments } from "@/lib/payments/compare";
import { PretendProvider } from "@/lib/payments/pretend";
import { settleCheckout } from "@/lib/payments/settle";
import { GET } from "@/app/api/cron/payments-nightly/route";
import { scheduledJobs } from "@/lib/launch-env";

const service = () => moneyClient(db) as unknown as SupabaseClient;
/** Late enough that everything made in the test counts as settled. */
const tonight = () => new Date(Date.now() + 3 * 3600_000);
const compare = () => comparePayments(service(), provider, tonight());
const charge = () => rows(db, "payments")[0];
const keys = () => rows(db, "payment_mismatches").map((m) => String(m.mismatch_key).split(":")[0]);
async function open() {
  const r = await openDuesCheckout(service(), provider, { paymentId: CHARGE, returnPath: "/payments" });
  if (!r.ok) throw new Error(r.error);
  return r;
}

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  provider = new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("the nightly comparison", () => {
  it("says nothing when both sides agree", async () => {
    const { checkoutId } = await open();
    provider.pay(checkoutId);
    await settleCheckout(service(), provider, checkoutId);
    expect(await compare()).toMatchObject({ found: 0 });
    expect(rows(db, "tasks")).toHaveLength(0);
  });

  it("a payment we never recorded becomes one task, however many nights it runs, and no money changes", async () => {
    const { checkoutId } = await open();
    provider.pay(checkoutId);
    await compare();
    await compare();
    expect(keys()).toEqual(["unrecorded"]);
    expect(rows(db, "tasks")).toHaveLength(1);
    expect(charge()).toMatchObject({ paid_amount: 0, status: "pending" });
  });

  it("finds a payment we recorded that the provider does not have as paid", async () => {
    const { checkoutId } = await open();
    provider.pay(checkoutId);
    await settleCheckout(service(), provider, checkoutId);
    provider.pay(checkoutId, { status: "open" });
    await compare();
    expect(keys()).toEqual(["not_paid"]);
  });

  it("finds a refund made outside the app", async () => {
    const { checkoutId } = await open();
    provider.pay(checkoutId);
    await settleCheckout(service(), provider, checkoutId);
    await provider.refund({ paymentRef: provider.paymentRef(checkoutId), amountCents: 2500, key: "by-hand" });
    await compare();
    expect(keys()).toEqual(["refund"]);
    expect(charge().paid_amount).toBe(100);
  });

  it("finds a payment with no record here at all", async () => {
    provider.addUnknown({ id: "cs_stray", metadata: { orgId: ORG, purpose: "dues" } });
    await compare();
    expect(keys()).toEqual(["unknown"]);
  });

  it("leaves the last hour alone, since those may still be on their way", async () => {
    const { checkoutId } = await open();
    provider.pay(checkoutId);
    expect(await comparePayments(service(), provider, new Date())).toMatchObject({ found: 0 });
  });
});

describe("the nightly job", () => {
  const call = (secret?: string) => GET(new Request("https://t.test/api/cron/payments-nightly", { headers: secret ? { authorization: `Bearer ${secret}` } : {} }));
  const runs = () => rows(db, "scheduled_job_runs");
  const strayPayment = () => provider.addUnknown({ id: "cs_stray", metadata: { orgId: ORG }, createdAt: new Date(Date.now() - 5 * 3600_000).toISOString() });
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder");
  });

  it("isn't on the schedule yet", () => {
    expect(scheduledJobs.map((j) => j.path)).not.toContain("/api/cron/payments-nightly");
  });

  it("needs the schedule's secret, and records nothing without it", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("wrong")).status).toBe(401);
    expect(runs()).toHaveLength(0);
  });

  it("records each run, makes one task for a difference, and none the second night", async () => {
    strayPayment();
    const money = structuredClone(rows(db, "payments"));
    expect((await call("s3cret")).status).toBe(200);
    expect(rows(db, "tasks")).toHaveLength(1);
    expect((await call("s3cret")).status).toBe(200);
    expect(rows(db, "tasks")).toHaveLength(1);
    expect(runs().map((r) => [r.job, r.outcome, (r.counts as { found: number }).found])).toEqual([["payments-nightly", "completed", 1], ["payments-nightly", "completed", 1]]);
    expect(rows(db, "payments")).toEqual(money);
  });

  it("is a failed run when a difference could not be written down", async () => {
    strayPayment();
    db.failOn.add("rpc.report_payment_mismatch");
    expect((await call("s3cret")).status).toBe(500);
    expect(runs()).toMatchObject([{ outcome: "failed", error: "1 of 1 differences could not be written down" }]);
  });

  it("does nothing while card payments are not set up", async () => {
    provider = null as never;
    expect(await (await call("s3cret")).json()).toEqual({ skipped: "Card payments are not set up." });
    expect(rows(db, "tasks")).toHaveLength(0);
  });
});
