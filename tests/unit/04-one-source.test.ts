import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMoneyDb, moneyClient, ORG, ORG2, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
const state = vi.hoisted(() => ({ provider: null as unknown }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/payments/provider", () => ({ getPaymentProvider: () => state.provider, loadPaymentProvider: async () => state.provider }));

import { applyBudgetSync } from "@/lib/budget-sync";
import { loadBankSpending, loadCampaignGiving, loadDuesTotals, loadMemberDues, loadMoneyLedger, loadPlatformMoney } from "@/lib/finance-totals";
import { openDuesCheckout } from "@/lib/payments/checkout";
import { PretendProvider } from "@/lib/payments/pretend";
import { settleCheckout } from "@/lib/payments/settle";
import { POST as refundRoute } from "@/app/api/payments/refund/route";
import { PATCH as editBudget } from "@/app/api/budget/route";
import { POST as syncRoute } from "@/app/api/budget/sync/route";
import { GET as budgetLedger } from "@/app/api/budget/ledger/route";
import { GET as dashboard } from "@/app/api/finance/dashboard/route";
import { GET as summary } from "@/app/api/finance/summary/route";
import { GET as adminOrg } from "@/app/api/platform-admin/org/route";
import { GET as adminStats } from "@/app/api/platform-admin/stats/route";
import { GET as adminUsage } from "@/app/api/platform-admin/usage/route";

const client = () => moneyClient(db) as unknown as SupabaseClient;
const get = () => new Request(`https://t.test/api?org_id=${ORG}`);
const body = async (res: Response) => { expect(res.status).toBe(200); return res.json(); };
const id = (kind: string, n: number) => `${kind}-${String(n).padStart(6, "0")}`;

/**
 * 148 members, two semesters of four charges each: 1,184 charges. The database
 * test (ajay_3_one_source.test.sql) makes the same ones and expects the same totals.
 */
const EXPECTED = {
  charged: 88_850, collected: 40_250, outstanding: 48_600, overdueAmount: 18_300, overdueCharges: 318,
  membersOwing: 123, membersOverdue: 98, unappliedCredit: 125, collectionRate: 45,
};
/** Applied to charges. No late fee has been paid yet. */
const RECEIVED = 40_375;
const AMOUNTS = [250, 50, 30, 20];
const TITLES = ["dues", "social_fees", "housing", "merchandise"];
function charge(i: number, spring: boolean, k: number): { paid_amount: number; status: string } {
  const amount = AMOUNTS[k];
  const kind = i % 6;
  if (!spring) {
    if (kind === 0) return { paid_amount: amount, status: "paid" };
    if (kind === 1 && k === 0) return { paid_amount: 100, status: "partial" };
    if (kind === 2 && k === 0) return { paid_amount: 300, status: "paid" };
    if (kind === 3) return { paid_amount: 0, status: "refunded" };
    if (kind === 4) return { paid_amount: 0, status: k === 0 ? "waived" : "overdue" };
    return { paid_amount: 0, status: "pending" };
  }
  if (kind === 0) return { paid_amount: k === 3 ? 25 : amount, status: "paid" };
  // Paid in full once, then $30 of it was refunded.
  if (kind === 1 && k === 1) return { paid_amount: 20, status: "partial" };
  if (i % 2 === 0 && k === 0) return { paid_amount: amount, status: "paid" };
  return { paid_amount: 0, status: "pending" };
}

beforeEach(() => {
  vi.stubEnv("PLATFORM_ADMIN_EMAILS", "p@test.local");
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  db.tables.member_profiles = Array.from({ length: 148 }, (_, i) => ({ id: id("m", i), org_id: ORG, user_id: `m-${i}`, full_name: `Member ${i}`, membership_status: "active" }));
  db.tables.payments = Array.from({ length: 148 * 8 }, (_, n) => {
    const [i, spring, k] = [Math.floor(n / 8), n % 8 >= 4, n % 4];
    return {
      id: id("p", n), org_id: ORG, member_id: id("m", i), amount: AMOUNTS[k], due_date: spring ? "2099-02-15" : "2020-09-15",
      created_at: "2020-08-20T00:00:00Z", payment_items: { category: TITLES[k], title: TITLES[k] }, ...charge(i, spring, k),
    };
  });
  // Every member who pays by plan still has one charge.
  db.tables.payment_plans = db.tables.payments.filter((p) => p.status === "partial").map((p, n) => ({ id: id("plan", n), payment_id: p.id, installments: 3, installment_amount: 84 }));
  db.tables.philanthropy_campaigns = [{ id: "c1", org_id: ORG, raised_amount: 1200.5 }, { id: "c2", org_id: ORG, raised_amount: 99.5 }];
  db.tables.donations = [{ id: "d1", org_id: ORG, amount: 1200.5 }, { id: "d2", org_id: ORG, amount: 99.5 }, { id: "d3", org_id: ORG2, amount: 10 }];
  db.tables.reimbursements = [["paid", 40.25], ["paid", 9.75], ["approved", 30], ["submitted", 500], ["rejected", 900]]
    .map(([status, amount], n) => ({ id: id("r", n), org_id: ORG, status, amount, category: "other" }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("148 members, two semesters and more than 1,000 charges", () => {
  it("the dues totals are the ones worked out by hand", async () => {
    expect(rows(db, "payments")).toHaveLength(1184);
    expect(await loadDuesTotals(client(), ORG)).toEqual(EXPECTED);
  });

  it("the members add up to the chapter", async () => {
    const members = await loadMemberDues(client(), ORG);
    const sum = (key: "charged" | "outstanding" | "overdueAmount" | "overdueCharges" | "creditAvailable" | "paid") => members.reduce((s, m) => s + m[key], 0);
    expect(members).toHaveLength(148);
    expect({ charged: sum("charged"), outstanding: sum("outstanding"), overdueAmount: sum("overdueAmount"), overdueCharges: sum("overdueCharges"), unappliedCredit: sum("creditAvailable") })
      .toEqual({ charged: EXPECTED.charged, outstanding: EXPECTED.outstanding, overdueAmount: EXPECTED.overdueAmount, overdueCharges: EXPECTED.overdueCharges, unappliedCredit: EXPECTED.unappliedCredit });
    expect(sum("paid")).toBe(RECEIVED);
  });

  it("money received is what was collected plus credit nobody owes against", async () => {
    const ledger = await loadMoneyLedger(client(), ORG);
    expect(RECEIVED).toBe(EXPECTED.collected + EXPECTED.unappliedCredit);
    expect(ledger.totalCollected).toBe(RECEIVED + 1300);
    expect(ledger).toMatchObject({ philanthropyCampaigns: 1300, totalPaidReimbursements: 50, approvedReimbursementsUnpaid: 30, reimbursementCount: 5 });
  });

  it("every page and route shows those numbers", async () => {
    const totals = { duesCollected: EXPECTED.collected, duesOutstanding: EXPECTED.outstanding, duesExpected: EXPECTED.charged };
    expect((await body(await summary(get()))).summary).toEqual(EXPECTED);
    expect((await body(await dashboard(get()))).stats).toMatchObject(totals);
    expect((await body(await budgetLedger(get()))).ledger).toEqual(await loadMoneyLedger(client(), ORG));
    expect((await body(await adminOrg(get()))).stats.duesCollected).toBe(EXPECTED.collected);
  });

  it("the platform's two pages count the same money, over every chapter", async () => {
    rows(db, "payments").push({ id: "other", org_id: ORG2, member_id: null, amount: 80, paid_amount: 45, status: "partial" });
    expect(await loadPlatformMoney(client())).toEqual({ appliedToCharges: RECEIVED + 45, lateFees: 0, paymentsReceived: RECEIVED + 45, donationsReceived: 1310 });
    expect(await body(await adminStats())).toMatchObject({ paymentsVolume: RECEIVED + 45, donationsRaised: 1310 });
    expect((await body(await adminUsage())).paymentsVolumeAllTime).toBe(RECEIVED + 45);
  });
});

describe("a late fee", () => {
  const LATE = "44444444-4444-4444-8444-444444444499";
  let provider: PretendProvider;
  const totals = async () => {
    const [dues, ledger, platform] = [await loadDuesTotals(client(), ORG), await loadMoneyLedger(client(), ORG), await loadPlatformMoney(client())];
    return {
      collected: dues.collected - EXPECTED.collected,
      applied: ledger.appliedToCharges - RECEIVED, lateFees: ledger.lateFees, received: ledger.totalCollected - RECEIVED - 1300,
      platform: platform.paymentsReceived - RECEIVED, platformFees: platform.lateFees,
    };
  };
  const refund = (extra: object = {}) => refundRoute(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, paymentId: LATE, stripeRefund: true, ...extra }) }));
  const budgetLine = async () => {
    await applyBudgetSync(client(), ORG, "b1");
    return rows(db, "budget_lines").find((l) => l.category === "Late fees")?.actual ?? null;
  };
  beforeEach(async () => {
    provider = new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
    state.provider = provider;
    // $100 due long ago, with a $25 late fee, paid by card: $125 comes in and $100 goes to the charge.
    rows(db, "payments").push({ id: LATE, org_id: ORG, member_id: id("m", 0), amount: 100, paid_amount: 0, late_fee: 25, status: "pending", due_date: "2020-09-15", created_at: "2020-08-20T00:00:00Z" });
    db.tables.budgets = [{ id: "b1", org_id: ORG, event_id: null, budget_lines: rows(db, "budget_lines") }];
    const opened = await openDuesCheckout(client(), provider, { paymentId: LATE, returnPath: "/payments" });
    if (!opened.ok) throw new Error(opened.error);
    provider.pay(opened.checkoutId);
    await settleCheckout(client(), provider, opened.checkoutId);
  });

  it("is money received, but not dues collected", async () => {
    expect(await totals()).toEqual({ collected: 100, applied: 100, lateFees: 25, received: 125, platform: 125, platformFees: 25 });
    expect((await body(await budgetLedger(get()))).ledger.incomeByLine).toContainEqual({ line: "Late fees", amount: 25 });
    expect((await body(await adminStats())).paymentsVolume).toBe(RECEIVED + 125);
    expect((await body(await adminUsage())).paymentsVolumeAllTime).toBe(RECEIVED + 125);
    expect(await budgetLine()).toBe(25);
  });

  it("goes back with a full refund, in every total", async () => {
    expect(await budgetLine()).toBe(25);
    expect((await refund()).status).toBe(200);
    expect(provider.refunds[0].amountCents).toBe(12500);
    expect(await totals()).toEqual({ collected: 0, applied: 0, lateFees: 0, received: 0, platform: 0, platformFees: 0 });
    expect(await budgetLine()).toBe(0);
  });

  it("stays when only part of the charge is refunded", async () => {
    expect((await refund({ amount: 40 })).status).toBe(200);
    expect(await totals()).toMatchObject({ applied: 60, lateFees: 25, received: 85, platform: 85 });
  });

  it("still counts while its refund is pending", async () => {
    provider.holdRefunds = true;
    expect((await refund()).status).toBe(202);
    expect(await totals()).toMatchObject({ applied: 100, lateFees: 25, received: 125, platform: 125 });
  });
});

describe("a budget after its only payment is refunded", () => {
  const ONLY = "44444444-4444-4444-8444-444444444498";
  let provider: PretendProvider;
  const lines = () => Object.fromEntries(rows(db, "budget_lines").map((l) => [l.category, Number(l.actual)]));
  const line = (category: string) => rows(db, "budget_lines").find((l) => l.category === category)!;
  const sync = () => applyBudgetSync(client(), ORG, "b1");
  const pay = async () => {
    const opened = await openDuesCheckout(client(), provider, { paymentId: ONLY, returnPath: "/payments" });
    if (!opened.ok) throw new Error(opened.error);
    provider.pay(opened.checkoutId);
    await settleCheckout(client(), provider, opened.checkoutId);
  };
  const refund = async () => {
    const res = await refundRoute(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, paymentId: ONLY, stripeRefund: true }) }));
    expect(res.status).toBe(200);
  };
  beforeEach(() => {
    provider = new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
    state.provider = provider;
    Object.assign(db.tables, {
      philanthropy_campaigns: [], reimbursements: [], budget_lines: [],
      payments: [{ id: ONLY, org_id: ORG, member_id: id("m", 0), amount: 100, paid_amount: 0, late_fee: 25, status: "pending", due_date: "2020-09-15", created_at: "2020-08-20T00:00:00Z", payment_items: { category: "dues", title: "Dues" } }],
    });
    db.tables.budgets = [{ id: "b1", org_id: ORG, event_id: null, budget_lines: rows(db, "budget_lines") }];
  });

  it("has both lines at zero, the $100 and the $25 fee", async () => {
    await pay();
    await sync();
    expect(lines()).toEqual({ "Chapter dues": 100, "Late fees": 25 });
    await refund();
    const { updates } = await sync();
    expect(lines()).toEqual({ "Chapter dues": 0, "Late fees": 0 });
    expect(updates.map((u) => [u.category, u.previous, u.next]).sort()).toEqual([["Chapter dues", 100, 0], ["Late fees", 25, 0]]);
    expect((await sync()).updates).toEqual([]);
  });

  it("clears a line the budget started with, once the sync has filled it", async () => {
    rows(db, "budget_lines").push({ id: "start", budget_id: "b1", category: "Chapter dues", type: "income", description: "Linked to Payments", budgeted: 500, actual: 0 });
    await pay();
    await sync();
    await refund();
    await sync();
    expect(lines()).toEqual({ "Chapter dues": 0, "Late fees": 0 });
    expect(line("Chapter dues")).toMatchObject({ id: "start", budgeted: 500 });
  });

  it("keeps amounts someone typed", async () => {
    rows(db, "budget_lines").push(
      { id: "bake", budget_id: "b1", category: "Bake sale", type: "income", description: "Cash box", budgeted: 0, actual: 75 },
      { id: "merch", budget_id: "b1", category: "Merchandise income", type: "income", description: "Linked to Payments", budgeted: 0, actual: 40 },
    );
    await pay();
    await sync();
    await refund();
    // After the refund the treasurer writes in cash that came some other way.
    line("Chapter dues").actual = 60;
    await sync();
    expect(lines()).toEqual({ "Bake sale": 75, "Merchandise income": 40, "Chapter dues": 60, "Late fees": 0 });
  });

  // Before migration 320 a line didn't say what the sync wrote on it. The log of each sync does.
  const before320 = (actual: number, logged?: number, over: object = {}) => {
    rows(db, "budget_lines").push({ id: "old", budget_id: "b1", category: "Chapter dues", type: "income", description: "Synced from Payments module", budgeted: 100, actual, ...over });
    db.tables.audit_logs = logged === undefined ? [] : [
      { org_id: ORG, action: "budget_synced", resource_id: "b1", created_at: "2026-11-01T00:00:00Z", metadata: { updates: [{ lineId: "old", category: "Chapter dues", previous: 0, next: 40 }] } },
      { org_id: ORG, action: "budget_synced", resource_id: "b1", created_at: "2026-12-01T00:00:00Z", metadata: { updates: [{ lineId: "old", category: "Chapter dues", previous: 40, next: logged }] } },
      { org_id: ORG, action: "budget_synced", resource_id: "b1", created_at: "2026-12-02T00:00:00Z", metadata: { updates: [] } },
    ];
  };

  it.each([["the log matches the amount", 100], ["the log is someone's own entry", 100], ["the log says another amount", 40]])("an older amount stays and is listed for review when %s", async (_what, logged) => {
    before320(100, logged);
    const { updates, kept } = await sync();
    expect(updates).toEqual([]);
    expect(kept).toEqual([{ lineId: "old", category: "Chapter dues", entered: 100, calculated: 0, lastSynced: logged }]);
    expect(lines()).toEqual({ "Chapter dues": 100 });
    // A payment doesn't change it either, and the other lines are still synced.
    await pay();
    await sync();
    expect(lines()).toEqual({ "Chapter dues": 100, "Late fees": 25 });
  });

  it("keeps an older line edited from $100 to $60, whatever its description says", async () => {
    before320(60, 100);
    const { updates, kept } = await sync();
    expect(lines()).toEqual({ "Chapter dues": 60 });
    expect(updates).toEqual([]);
    expect(kept).toEqual([{ lineId: "old", category: "Chapter dues", entered: 60, calculated: 0, lastSynced: 100 }]);
    // Nor does a new payment change it.
    await pay();
    expect((await sync()).kept).toEqual([{ lineId: "old", category: "Chapter dues", entered: 60, calculated: 100, lastSynced: 100 }]);
    expect(lines()).toEqual({ "Chapter dues": 60, "Late fees": 25 });
  });

  it("leaves an older line alone when nothing says who wrote it", async () => {
    before320(100);
    await sync();
    expect(lines()).toEqual({ "Chapter dues": 100 });
  });

  it.each(["Reimbursements (paid)", "Reimbursements (approved, unpaid)", "Reimbursement: food"])("keeps a typed amount on %s", async (category) => {
    before320(45, undefined, { category, type: "expense", description: "Synced from paid reimbursements" });
    await sync();
    expect(lines()).toEqual({ [category]: 45 });
    db.tables.reimbursements = [{ id: "r1", org_id: ORG, status: "paid", amount: 30, category: "other" }];
    await sync();
    expect(lines()[category]).toBe(45);
  });

  it("keeps a typed amount on a line reimbursements were filed against", async () => {
    before320(45, undefined, { category: "Food", type: "expense", description: "Groceries" });
    db.tables.reimbursements = [{ id: "r1", org_id: ORG, status: "paid", amount: 30, category: "other", budget_line_id: "old" }];
    expect((await sync()).kept).toEqual([{ lineId: "old", category: "Food", entered: 45, calculated: 30, lastSynced: null }]);
    expect(lines()).toEqual({ Food: 45 });
  });

  const type = async (lineId: string, actual: number) => {
    const res = await editBudget(new Request("https://t.test/api", { method: "PATCH", body: JSON.stringify({ orgId: ORG, lineId, actual }) }));
    expect(res.status).toBe(200);
  };
  it.each([60, 100, 0])("keeps $%i typed on a synced line, even when it is what the sync wrote", async (typed) => {
    await pay();
    await sync();
    // The editing route looks the line up through its budget.
    Object.assign(line("Chapter dues"), { "budgets.org_id": ORG });
    await type(String(line("Chapter dues").id), typed);
    await sync();
    expect(line("Chapter dues").actual).toBe(typed);
    await refund();
    await sync();
    expect(lines()).toEqual({ "Chapter dues": typed, "Late fees": 0 });
  });

  it("doesn't write over an amount typed while it was working", async () => {
    await pay();
    await sync();
    await refund();
    const base = client();
    const typing = { ...base, from: (table: string) => {
      const query = base.from(table);
      if (table !== "budget_lines") return query;
      const update = query.update;
      return Object.assign(query, { update: (v: Record<string, unknown>) => { line("Chapter dues").actual = 60; return update(v); } });
    } } as unknown as ReturnType<typeof client>;
    const { updates, kept } = await applyBudgetSync(typing, ORG, "b1");
    expect(lines()).toEqual({ "Chapter dues": 60, "Late fees": 0 });
    expect(updates.map((u) => u.category)).toEqual(["Late fees"]);
    expect(kept).toMatchObject([{ category: "Chapter dues", entered: 60, calculated: 0 }]);
  });

  it.each([["can't be read", () => { db.failOn.add("audit_logs.select"); }], ["holds nonsense", () => { db.tables.audit_logs = [{ org_id: ORG, action: "budget_synced", resource_id: "b1", created_at: "x", metadata: { updates: "nonsense" } }, { org_id: ORG, action: "budget_synced", resource_id: "b1", created_at: "x", metadata: null }]; }]])("still finishes when the log %s", async (_what, broken) => {
    before320(100, 100);
    await pay();
    broken();
    const { kept } = await sync();
    expect(lines()).toEqual({ "Chapter dues": 100, "Late fees": 25 });
    expect(kept).toEqual([]);
    await refund();
    expect((await sync()).kept).toEqual([{ lineId: "old", category: "Chapter dues", entered: 100, calculated: 0, lastSynced: null }]);
  });

  it("goes back to the sync only when an officer hands the line over", async () => {
    before320(60, 100);
    Object.assign(line("Chapter dues"), { "budgets.org_id": ORG });
    await pay();
    await sync();
    const hand = (seen: number) => editBudget(new Request("https://t.test/api", { method: "PATCH", body: JSON.stringify({ orgId: ORG, action: "hand_to_sync", lineId: "old", actual: seen }) }));
    // Someone typed another amount since this officer looked.
    expect((await hand(75)).status).toBe(409);
    await sync();
    expect(lines()).toMatchObject({ "Chapter dues": 60 });
    expect((await hand(60)).status).toBe(200);
    await sync();
    expect(lines()).toEqual({ "Chapter dues": 100, "Late fees": 25 });
    await refund();
    await sync();
    expect(lines()).toEqual({ "Chapter dues": 0, "Late fees": 0 });
  });

  it("takes an approved reimbursement off its line once it is paid", async () => {
    db.tables.reimbursements = [{ id: "r1", org_id: ORG, status: "approved", amount: 30, category: "other" }];
    await sync();
    expect(lines()).toEqual({ "Reimbursements (approved, unpaid)": 30 });
    rows(db, "reimbursements")[0].status = "paid";
    await sync();
    expect(lines()).toEqual({ "Reimbursements (approved, unpaid)": 0, "Reimbursements (paid)": 30 });
  });

  it.each([
    ["a new line", "budget_lines.insert", async () => { await pay(); }],
    ["a cleared line", "budget_lines.update", async () => { await pay(); await sync(); await refund(); }],
    ["the log", "audit_logs.insert", async () => { await pay(); }],
    ["the budget itself", "budgets.select", async () => { await pay(); }],
  ])("never reports success when %s can't be saved or read", async (_what, fails, before) => {
    await before();
    db.failOn.add(fails);
    const res = await syncRoute(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, budgetId: "b1" }) }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "The budget wasn't updated. Try again." });
  });
});

describe("campaign totals", () => {
  beforeEach(() => {
    db.tables.philanthropy_campaigns = Array.from({ length: 1100 }, (_, n) => ({ id: id("c", n), org_id: ORG, title: `Drive ${n}`, raised_amount: 0.1, goal_amount: 5, is_active: true }));
  });

  it("count every campaign, the same on the budget and on the platform page", async () => {
    expect(await loadCampaignGiving(client(), ORG)).toMatchObject({ raised: 110 });
    expect((await loadMoneyLedger(client(), ORG)).philanthropyCampaigns).toBe(110);
    const chapter = await body(await adminOrg(get()));
    expect(chapter.stats.philanthropyRaised).toBe(110);
    expect(chapter.campaigns).toHaveLength(1100);
  });
});

describe("money spent from the bank account", () => {
  const spend = (amount: number, extra: object = {}) => rows(db, "finance_transactions").push({ id: id("t", rows(db, "finance_transactions").length), org_id: ORG, source: "plaid", category_key: "food", occurred_at: "2099-01-01T00:00:00Z", amount, ...extra });

  it("counts every purchase since the date, and nothing else", async () => {
    for (let i = 0; i < 1100; i += 1) spend(-0.1);
    spend(-5, { category_key: null });
    spend(700);
    spend(-900, { source: "manual" });
    spend(-900, { occurred_at: "2001-01-01T00:00:00Z" });
    spend(-900, { org_id: ORG2 });
    expect(await loadBankSpending(client(), ORG, new Date("2098-01-01"))).toEqual({ total: 115, byCategory: { food: 110, misc: 5 } });
    expect((await body(await dashboard(get()))).stats.totalSpent).toBe(115);
  });
});

describe("a read that fails is an error, never a smaller total", () => {
  it.each([
    ["payments.select", [() => dashboard(get()), () => budgetLedger(get()), () => adminOrg(get())]],
    ["philanthropy_campaigns.select", [() => budgetLedger(get()), () => adminOrg(get())]],
    ["member_profiles.select", [() => adminOrg(get())]],
    ["events.select", [() => adminOrg(get())]],
    ["incident_reports.select", [() => adminOrg(get())]],
    ["organizations.select", [() => adminOrg(get())]],
    ["rpc.org_late_fees_received", [() => budgetLedger(get())]],
    ["reimbursements.select", [() => budgetLedger(get())]],
    ["finance_transactions.select", [() => dashboard(get())]],
    ["rpc.platform_money_totals", [() => adminStats(), () => adminUsage()]],
  ] as Array<[string, Array<() => Promise<Response>>]>)("%s", async (what, calls) => {
    db.failOn.add(what);
    for (const call of calls) {
      const res = await call();
      expect(res.status).toBe(500);
      expect((await res.json()).error).not.toMatch(/db failure/);
    }
  });
});
