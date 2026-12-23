import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createMoneyDb, moneyClient, newId, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => moneyClient(db),
  createServiceClient: async () => moneyClient(db),
}));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));

import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { POST as createCharge, GET as listCharges } from "@/app/api/payments/route";
import { POST as logByHand } from "@/app/api/payments/manual/route";
import { GET as financeDashboard } from "@/app/api/finance/dashboard/route";
import { GET as summary } from "@/app/api/finance/summary/route";

const client = () => moneyClient(db) as unknown as SupabaseClient;
const post = (body: unknown) => new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...(body as object) }) });
const get = () => new Request(`https://t.test/api?org_id=${ORG}`);

function addMembers(count: number) {
  db.tables.member_profiles = Array.from({ length: count }, (_, i) => ({
    id: newId(), org_id: ORG, user_id: `m-${i}`, full_name: `Member ${i}`, email: `m${i}@test.local`, membership_status: i % 5 ? "active" : "new_member",
  }));
}

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  db.tables.payments = [];
  // The masked view reads the same rows.
  Object.defineProperty(db.tables, "payment_charges", { get: () => db.tables.payments, set: () => {}, enumerable: true, configurable: true });
  // Card payments switched off everywhere.
  db.tables.platform_settings = [{ key: "payments_mode", value: { mode: "off" } }];
  db.tables.org_payment_settings = [];
});

describe("dues with card payments off", () => {
  it("a treasurer charges 148 members and logs a check, and every page reads the same totals", async () => {
    addMembers(148);
    const made = await createCharge(post({ title: "Fall dues", amount: 250, dueDate: "2099-09-15" }));
    expect(made.status).toBe(201);
    expect((await made.json()).membersCharged).toBe(148);

    const first = rows(db, "payments")[0];
    expect((await logByHand(post({ paymentId: first.id, amount: 250, method: "check", notes: "Check 1042" }))).status).toBe(200);

    const shared = (await loadFinanceSnapshot(client(), ORG)).summary;
    expect(shared).toMatchObject({ charged: 37_000, collected: 250, outstanding: 36_750, membersOwing: 147 });
    expect((await (await summary(get())).json()).summary).toEqual(shared);
    expect((await (await financeDashboard(get())).json()).stats).toMatchObject({ duesCollected: 250, duesOutstanding: 36_750, duesExpected: 37_000 });
  });

  it("charging can't be repeated by sending the same form twice", async () => {
    addMembers(3);
    const requestKey = "99999999-9999-4999-8999-999999999999";
    await createCharge(post({ title: "Fall dues", amount: 250, requestKey }));
    const again = await createCharge(post({ title: "Fall dues", amount: 250, requestKey }));
    expect(again.status).toBe(200);
    expect(rows(db, "payments")).toHaveLength(3);
  });

  it("a charge that could not be given to members leaves nothing behind", async () => {
    addMembers(3);
    db.failOn.add("payments.insert");
    expect((await createCharge(post({ title: "Fall dues", amount: 250 }))).status).toBe(500);
    expect(rows(db, "payment_items")).toHaveLength(0);
  });
});

describe("chapters with more than 1,000 charges", () => {
  beforeEach(() => {
    addMembers(500);
    for (const m of db.tables.member_profiles) for (let i = 0; i < 5; i += 1) {
      rows(db, "payments").push({ id: newId(), org_id: ORG, member_id: m.id, amount: 10, paid_amount: i === 0 ? 10 : 0, status: i === 0 ? "paid" : "pending", due_date: "2099-01-01", late_fee: 0 });
    }
  });

  it("the shared totals count all of them", async () => {
    expect((await loadFinanceSnapshot(client(), ORG)).summary).toMatchObject({ charged: 25_000, collected: 5_000, outstanding: 20_000 });
  });

  it("the finance dashboard and the dues list do too", async () => {
    expect((await (await financeDashboard(get())).json()).stats).toMatchObject({ duesCollected: 5_000, duesOutstanding: 20_000 });
    expect(await (await listCharges(get())).json()).toHaveLength(2_500);
  });

  it("a failed read is an error, never a smaller total", async () => {
    db.failOn.add("payments.select");
    db.failOn.add("payment_charges.select");
    await expect(loadFinanceSnapshot(client(), ORG)).rejects.toBeTruthy();
  });
});
