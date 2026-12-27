import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMoneyDb, moneyClient, ORG, ORG2, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));

import { loadBankSpending, loadDuesTotals, loadMemberDues, loadMoneyLedger, loadPlatformMoney } from "@/lib/finance-totals";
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
    expect(await loadPlatformMoney(client())).toEqual({ paymentsReceived: RECEIVED + 45, donationsReceived: 1310 });
    expect(await body(await adminStats())).toMatchObject({ paymentsVolume: RECEIVED + 45, donationsRaised: 1310 });
    expect((await body(await adminUsage())).paymentsVolumeAllTime).toBe(RECEIVED + 45);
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
    ["philanthropy_campaigns.select", [() => budgetLedger(get())]],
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
