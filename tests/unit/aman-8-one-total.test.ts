import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMoneyDb, moneyClient, newId, ORG, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
/** Whether the signed-in person may see the whole chapter's dues. */
let maySee: boolean | "broken";
const client = () => {
  const base = moneyClient(db) as unknown as SupabaseClient;
  return new Proxy(base, { get: (target, key) => {
    if (key !== "rpc") return Reflect.get(target, key);
    return (fn: string, args: object) => {
      if (fn === "can_view_org_payments") return Promise.resolve(maySee === "broken" ? { data: null, error: { code: "57014" } } : { data: maySee, error: null });
      if (fn === "effective_permissions") return Promise.resolve({ data: ["view_reports", "view_payments", "manage_payments"], error: null });
      return (target.rpc as (f: string, a: object) => unknown)(fn, args);
    };
  } });
};
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client(), createServiceClient: async () => client() }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
import { GET as dashboard } from "@/app/api/finance/dashboard/route";
import { GET as summary } from "@/app/api/finance/summary/route";
import { GET as rewind } from "@/app/api/reports/semester-rewind/route";
import { buildAiOrgContext } from "@/lib/ai-org-context";
import { computeDuesForecast, type PaymentSummary } from "@/lib/dues-forecast";
import { loadDuesTotals, loadDuesTotalsIfAllowed, loadMemberDues, loadMoneyLedger, loadOneMemberDues, loadVisibleMemberDues } from "@/lib/finance-totals";
import { computePerMemberCost } from "@/lib/per-member-cost";
import type { MemberProfile } from "@/types";

const get = () => new Request(`https://t.test/api?org_id=${ORG}&orgId=${ORG}`);
/** 148 members with eight charges each: paid, part paid, open, waived, refunded, paid too much, and a failed checkout. */
function bigChapter() {
  const members = Array.from({ length: 148 }, (_, i) => ({ id: newId(), org_id: ORG, user_id: `m-${i}`, full_name: `Member ${i}`, email: `m${i}@test.local`, membership_status: "active", attendance_rate: 100 }));
  const kinds = [["paid", 300, 300], ["partial", 200, 50.25], ["pending", 120.1, 0], ["waived", 500, 0], ["refunded", 80, 80], ["paid", 40, 45], ["failed", 25.05, 0], ["overdue", 60, 10]] as const;
  db.tables.member_profiles = members;
  db.tables.payments = members.flatMap((m, i) => kinds.map(([status, amount, paid_amount], k) => ({
    id: newId(), org_id: ORG, member_id: m.id, amount, paid_amount, status, due_date: k % 2 ? "2099-09-15" : "2099-10-15", created_at: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`, late_fee: 0,
  })));
  return members as unknown as MemberProfile[];
}

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  maySee = true;
  Object.defineProperty(db.tables, "payment_charges", { get: () => db.tables.payments, set: () => {}, enumerable: true, configurable: true });
  db.tables.platform_settings = [{ key: "payments_mode", value: { mode: "off" } }];
  db.tables.org_payment_settings = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("148 members and 1,184 charges", () => {
  it("show the same totals on Dues, Home, finance, the forecast, the budget's members and the report", async () => {
    const members = bigChapter();
    expect(db.tables.payments).toHaveLength(1184);
    const dues = await loadDuesTotals(client(), ORG);
    // For each member: 745.15 charged, and 5 paid too much covers part of what is open.
    expect(dues).toMatchObject({ charged: 110_282.2, collected: 59_977, outstanding: 50_305.2, membersOwing: 148, unappliedCredit: 0 });

    expect((await (await summary(get())).json()).summary).toEqual(dues);
    expect((await (await dashboard(get())).json()).stats).toMatchObject({ duesExpected: dues.charged, duesCollected: dues.collected, duesOutstanding: dues.outstanding });
    expect(await loadDuesTotalsIfAllowed(client(), ORG)).toEqual(dues);

    const forecast = computeDuesForecast(db.tables.payments as unknown as PaymentSummary[], dues);
    expect([forecast.totalExpected, forecast.totalCollected, forecast.totalOutstanding, forecast.collectionRate]).toEqual([dues.charged, dues.collected, dues.outstanding, dues.collectionRate]);

    const rows = computePerMemberCost(members, await loadMemberDues(client(), ORG), [], 0);
    expect(rows).toHaveLength(148);
    expect(rows.reduce((cents, r) => cents + Math.round(r.duesOwed * 100), 0) / 100).toBe(dues.outstanding);
    const one = await loadOneMemberDues(client(), ORG, members[0].id);
    expect([one?.charged, one?.outstanding]).toEqual([745.15, 339.9]);

    const report = (await (await rewind(get())).json()).summary;
    expect(report.unpaidBalances).toBe(dues.outstanding);
    expect(report.totalRevenue).toBe((await loadMoneyLedger(client(), ORG)).totalCollected);
    expect(await buildAiOrgContext(client(), ORG)).toContain(`$${dues.outstanding.toFixed(2)} owed by 148 members`);
  });
});

describe("part of a total is never shown as the total", () => {
  it("someone who may only see their own dues gets none, on the pages, the report and the assistant", async () => {
    bigChapter();
    maySee = false;
    expect(await loadDuesTotalsIfAllowed(client(), ORG)).toBeNull();
    const res = await (await rewind(get())).json();
    expect([res.summary.unpaidBalances, res.summary.totalRevenue]).toEqual([null, null]);
    expect(res.recommendations.join()).not.toMatch(/dues/i);
    expect(await buildAiOrgContext(client(), ORG)).not.toMatch(/balances/i);
  });
  it("a member's page never shows $0 because the charges were hidden or couldn't be read", async () => {
    const [first] = bigChapter();
    expect(await loadVisibleMemberDues(client(), ORG, first.id, false)).toMatchObject({ state: "shown", dues: { outstanding: 339.9 } });
    maySee = false;
    expect(await loadVisibleMemberDues(client(), ORG, first.id, false)).toEqual({ state: "hidden" });
    expect(await loadVisibleMemberDues(client(), ORG, first.id, true)).toMatchObject({ state: "shown", dues: { outstanding: 339.9 } });
    maySee = "broken";
    expect(await loadVisibleMemberDues(client(), ORG, first.id, false)).toEqual({ state: "failed" });
    maySee = true;
    db.failOn.add("payments.select");
    expect(await loadVisibleMemberDues(client(), ORG, first.id, false)).toEqual({ state: "failed" });
  });
  it("a read that fails gives nothing, and the report says it couldn't load", async () => {
    bigChapter();
    maySee = "broken";
    expect(await loadDuesTotalsIfAllowed(client(), ORG)).toBeNull();
    expect((await rewind(get())).status).toBe(500);
    maySee = true;
    db.failOn.add("payments.select");
    expect(await loadDuesTotalsIfAllowed(client(), ORG)).toBeNull();
    expect((await rewind(get())).status).toBe(500);
  });
  it("a member who was never charged owes nothing", async () => {
    const [first] = bigChapter();
    db.tables.payments = [];
    expect(await loadOneMemberDues(client(), ORG, first.id)).toBeNull();
    expect(computePerMemberCost([first], [], [], 100)[0]).toMatchObject({ duesPaid: 0, duesOwed: 0, estimatedChapterCost: 100 });
  });
});

it("no page or shared helper adds up dues from raw charges", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(dir, f.name)) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []));
  // The rules themselves, the health score's fallback, one event's income, and the months of the forecast.
  const ALLOWED = ["lib/finance-ledger.ts", "lib/health-score.ts", "lib/dues-forecast.ts", "lib/event-pnl.ts"];
  const found = [...files("app/(app)"), ...files("components"), ...files("lib")].filter((f) => !ALLOWED.includes(f)).flatMap((file) =>
    readFileSync(file, "utf8").split("\n").flatMap((line, i) => (/[pP]ayments?\b[^;]*\.reduce\([^;]*(paid_amount|\.amount)/.test(line) ? [`${file}:${i + 1}`] : [])));
  expect(found).toEqual([]);
});
