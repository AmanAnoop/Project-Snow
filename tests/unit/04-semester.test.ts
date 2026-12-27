import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMoneyDb, moneyClient, newId, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
vi.mock("@supabase/supabase-js", async (original) => ({
  ...(await original<typeof import("@supabase/supabase-js")>()),
  createClient: () => moneyClient(db),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
const pushed = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/push-notifications", () => ({ dispatchPushForNotification: async (_db: unknown, n: { userId: string }) => { pushed.push(n.userId); } }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));

import { GET as markOverdue } from "@/app/api/cron/overdue-dues/route";
import { GET as billAgain } from "@/app/api/cron/recurring-dues/route";
import { POST as createCharge } from "@/app/api/payments/route";
import { POST as logByHand } from "@/app/api/payments/manual/route";
import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { scheduledJobs } from "@/lib/launch-env";
import { computeCheckoutAmount, type PaymentCheckoutRow } from "@/lib/payment-checkout";

const post = (body: object) => new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) });
const nightly = () => new Request("https://t.test/cron", { headers: { authorization: "Bearer s3cret" } });
const at = (day: string) => vi.setSystemTime(new Date(`${day}T14:00:00Z`));
const charges = (member: string) => rows(db, "payments").filter((p) => p.member_id === member);
const postedOn = (member: string) => charges(member).map((p) => String(p.created_at).slice(0, 10));
const owedNow = (p: Record<string, unknown>) => computeCheckoutAmount(p as unknown as PaymentCheckoutRow, "America/Chicago");

/** Both nightly jobs, once a day, first and last day included. */
async function run(from: string, to: string) {
  for (let day = new Date(`${from}T14:00:00Z`); day <= new Date(`${to}T14:00:00Z`); day.setUTCDate(day.getUTCDate() + 1)) {
    vi.setSystemTime(day);
    expect((await markOverdue(nightly())).status).toBe(200);
    expect((await billAgain(nightly())).status).toBe(200);
  }
}

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://placeholder.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder-service-key");
  vi.useFakeTimers({ toFake: ["Date"] });
  pushed.length = 0;
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  db.tables.payments = [];
  db.tables.member_profiles = ["a", "b"].map((id) => ({ id, org_id: ORG, user_id: `u-${id}`, full_name: id, membership_status: "active" }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("a full semester, August to December", () => {
  it("adds a late fee once, only after the due date, and only to whoever still owes", async () => {
    at("2026-08-20");
    await createCharge(post({ title: "Fall dues", amount: 200, dueDate: "2026-09-15", lateFee: 25 }));
    const [a] = charges("a");
    const [b] = charges("b");

    await run("2026-08-21", "2026-09-15");
    expect([a.status, b.status]).toEqual(["pending", "pending"]);
    expect(owedNow(a)).toBe(200);

    at("2026-09-10");
    await logByHand(post({ paymentId: b.id, amount: 200, method: "check" }));

    await run("2026-09-16", "2026-12-15");
    expect([a.status, b.status]).toEqual(["overdue", "paid"]);
    // Three months late is still one fee.
    expect(owedNow(a)).toBe(225);
    expect(owedNow(b)).toBe(0);
    expect(charges("a")).toHaveLength(1);
    expect((await loadFinanceSnapshot(moneyClient(db) as never, ORG)).summary).toMatchObject({ charged: 400, collected: 200, outstanding: 200, overdueCharges: 1 });
  });

  it("one night's run marks each chapter by its own day", async () => {
    const chapters = { east: "America/New_York", west: "America/Los_Angeles" };
    for (const [id, timezone] of Object.entries(chapters)) {
      rows(db, "organizations").push({ id, name: id, timezone, settings: {} });
      rows(db, "payments").push({ id, org_id: id, member_id: null, amount: 50, paid_amount: 0, status: "pending", due_date: "2026-09-15" });
    }
    const status = () => ["east", "west"].map((id) => rows(db, "payments").find((p) => p.id === id)!.status);
    // 1 am in New York, still 10 pm on the due date in Los Angeles.
    vi.setSystemTime(new Date("2026-09-16T05:00:00Z"));
    expect((await markOverdue(nightly())).status).toBe(200);
    expect(status()).toEqual(["overdue", "pending"]);
    vi.setSystemTime(new Date("2026-09-16T12:00:00Z"));
    expect((await markOverdue(nightly())).status).toBe(200);
    expect(status()).toEqual(["overdue", "overdue"]);
  });

  it("the nightly run comes after the day has ended everywhere in the United States", () => {
    const [minute, hour] = scheduledJobs.find((j) => j.path.endsWith("/overdue-dues"))!.schedule.split(" ").map(Number);
    // Honolulu is the last, at 10:00 UTC.
    expect(hour * 60 + minute).toBeGreaterThanOrEqual(10 * 60);
  });

  it("an overdue notice goes once to each person who still belongs to the chapter", async () => {
    rows(db, "org_members").push(
      { id: "ma", org_id: ORG, user_id: "u-a", role: "general_member", status: "active" },
      { id: "mb", org_id: ORG, user_id: "u-b", role: "general_member", status: "removed" },
    );
    at("2026-08-20");
    await createCharge(post({ title: "Fall dues", amount: 200, dueDate: "2026-09-15" }));
    await run("2026-09-14", "2026-09-20");
    expect([...charges("a"), ...charges("b")].map((p) => p.status)).toEqual(["overdue", "overdue"]);
    expect(pushed).toEqual(["u-a"]);
  });

  it("a monthly charge bills each member on the same day every month", async () => {
    at("2026-08-20");
    await createCharge(post({ title: "House dues", amount: 50, recurring: true, recurringInterval: "monthly" }));
    expect(charges("a")).toHaveLength(1);
    await run("2026-08-21", "2026-12-15");
    const days = ["2026-08-20", "2026-09-20", "2026-10-20", "2026-11-20"];
    expect(postedOn("a")).toEqual(days);
    expect(postedOn("b")).toEqual(days);
  });

  it("a charge made on the 31st bills on the last day of shorter months, then on the 31st again", async () => {
    at("2026-08-31");
    await createCharge(post({ title: "House dues", amount: 50, recurring: true, recurringInterval: "monthly" }));
    await run("2026-09-01", "2027-03-31");
    expect(postedOn("a")).toEqual(["2026-08-31", "2026-09-30", "2026-10-31", "2026-11-30", "2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31"]);
  });

  it("a late run posts one charge and keeps the billing day", async () => {
    at("2026-08-20");
    await createCharge(post({ title: "House dues", amount: 50, recurring: true, recurringInterval: "monthly" }));
    await run("2026-11-02", "2026-11-20");
    expect(postedOn("a")).toEqual(["2026-08-20", "2026-11-02", "2026-11-20"]);
  });

  it("running the job twice in a day does not bill twice, and a new member joins at the next cycle", async () => {
    at("2026-08-20");
    await createCharge(post({ title: "House dues", amount: 50, recurring: true, recurringInterval: "monthly" }));
    rows(db, "member_profiles").push({ id: "c", org_id: ORG, user_id: "u-c", full_name: "c", membership_status: "new_member" });
    at("2026-09-19");
    await billAgain(nightly());
    expect(charges("a")).toHaveLength(1);
    at("2026-09-20");
    await Promise.all([billAgain(nightly()), billAgain(nightly())]);
    await billAgain(nightly());
    expect(charges("a")).toHaveLength(2);
    expect(charges("c")).toHaveLength(1);
  });

  it("semester dues bill once in the semester", async () => {
    at("2026-08-20");
    rows(db, "payment_items").push({ id: newId(), org_id: ORG, title: "Old", amount: 1, recurring: false });
    await createCharge(post({ title: "Dues", amount: 300, recurring: true, recurringInterval: "semesterly" }));
    await run("2026-08-21", "2026-12-15");
    expect(charges("a")).toHaveLength(1);
  });
});
