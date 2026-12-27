import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMoneyDb, moneyClient, newId, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
const inApp: string[] = [];
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async (_s: unknown, p: { userId: string }) => { inApp.push(p.userId); return { error: null }; } }));
vi.mock("@/lib/email", () => ({ sendBulkEmail: async (o: { to: string[] }) => ({ sent: o.to.length, failed: 0, mode: "log" }), textToHtml: (t: string) => t }));
vi.mock("@/lib/twilio", () => ({ sendSms: async () => ({ sid: "SM1", status: "queued" }) }));
vi.mock("@/lib/sms-branding", () => ({ getOrgSmsDisplayName: async () => "Alpha" }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
import { POST as charge } from "@/app/api/payments/route";
import { POST as launch } from "@/app/api/finance/dues/launch-semester/route";
import { POST as remind } from "@/app/api/payments/remind/route";

const ask = async (route: typeof charge, body: object) => {
  const res = await route(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) }));
  return { status: res.status, json: await res.json() };
};
const member = (id: string, extra: object = {}) => rows(db, "member_profiles").push({ id, org_id: ORG, user_id: `u-${id}`, full_name: `Member ${id}`, email: `${id}@test.local`, membership_status: "active", ...extra });
const owes = (memberId: string, extra: object = {}) => {
  const id = newId();
  rows(db, "payments").push({ id, org_id: ORG, member_id: memberId, amount: 50, paid_amount: 0, status: "pending", due_date: "2099-02-01", late_fee: 0, ...extra });
  return id;
};
const dues = { title: "Fall dues", amount: 300, dueDate: "2099-09-15" };

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  inApp.length = 0;
  db.tables.member_profiles = [];
  db.tables.payments = [];
  db.tables.payment_items = [];
  db.tables.payment_plans = [];
  for (const id of ["a", "b", "c"]) member(id);
  member("gone", { membership_status: "alumni" });
});

describe("charging dues", () => {
  it("says how many people it charges first, and saves nothing while doing it", async () => {
    expect((await ask(charge, { ...dues, preview: true })).json).toEqual({ members: 3 });
    expect(rows(db, "payment_items")).toHaveLength(0);
    expect(rows(db, "payments")).toHaveLength(0);
  });

  it("charges exactly the people it showed", async () => {
    const { status, json } = await ask(charge, { ...dues, expectedCount: 3, requestKey: newId() });
    expect([status, json.membersCharged]).toEqual([201, 3]);
    expect(rows(db, "payments").map((p) => p.member_id).sort()).toEqual(["a", "b", "c"]);
  });

  it("charges nobody when someone joined since the count, and gives the new number", async () => {
    member("d");
    const { status, json } = await ask(charge, { ...dues, expectedCount: 3, requestKey: newId() });
    expect([status, json]).toEqual([409, { error: "This now charges 4 members. Check and try again.", members: 4 }]);
    expect(rows(db, "payments")).toHaveLength(0);
  });

  it("a second try after a lost answer charges nobody twice, even when someone joined in between", async () => {
    const requestKey = newId();
    await ask(charge, { ...dues, expectedCount: 3, requestKey });
    member("d");
    const again = await ask(charge, { ...dues, expectedCount: 3, requestKey });
    expect([again.status, again.json.membersCharged]).toEqual([200, 3]);
    expect(rows(db, "payments")).toHaveLength(3);
  });

  it("the same charge from another form or phone a moment later charges nobody until the person says so", async () => {
    const requestKey = newId();
    await ask(charge, { ...dues, requestKey });
    const second = { ...dues, requestKey: newId() };
    expect(await ask(charge, second)).toMatchObject({ status: 409, json: { justCharged: requestKey } });
    expect(rows(db, "payments")).toHaveLength(3);
    // Another amount, name or day is another charge.
    expect((await ask(charge, { ...second, amount: 40 })).status).toBe(201);
    expect((await ask(charge, { ...dues, requestKey: newId(), againAfter: requestKey })).status).toBe(201);
    expect(rows(db, "payments")).toHaveLength(9);
  });

  it("two phones at the same moment charge once", async () => {
    const answers = await Promise.all([ask(charge, { ...dues, requestKey: newId() }), ask(charge, { ...dues, requestKey: newId() })]);
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    expect(rows(db, "payments")).toHaveLength(3);
  });

  it("two phones that both say again charge once more, and the second is asked about that one", async () => {
    const first = newId(), again = newId();
    await ask(charge, { ...dues, requestKey: first });
    expect((await ask(charge, { ...dues, requestKey: again, againAfter: first })).status).toBe(201);
    expect(await ask(charge, { ...dues, requestKey: newId(), againAfter: first })).toMatchObject({ status: 409, json: { justCharged: again } });
    expect(rows(db, "payments")).toHaveLength(6);
  });

  it("yes to one charge isn't yes to another one", async () => {
    const fall = newId(), late = newId();
    await ask(charge, { ...dues, requestKey: fall });
    await ask(charge, { ...dues, amount: 40, requestKey: late });
    // Asked about $300, then changed to $40, which was also just charged.
    expect(await ask(charge, { ...dues, amount: 40, requestKey: newId(), againAfter: fall })).toMatchObject({ status: 409, json: { justCharged: late } });
    expect(rows(db, "payments")).toHaveLength(6);
  });

  it("the finance setup charges nobody again either", async () => {
    await ask(charge, { ...dues, requestKey: newId() });
    const again = await ask(launch, { ...dues, requestKey: newId() });
    expect(again.status).toBe(409);
    expect(again.json.error).toMatch(/Nobody was charged again/);
    expect(rows(db, "payments")).toHaveLength(3);
  });

  it("next month's charge with the same name is not held up", async () => {
    await ask(charge, { ...dues, requestKey: newId() });
    for (const i of rows(db, "payment_items")) i.created_at = "2020-01-01T00:00:00Z";
    expect((await ask(charge, { ...dues, requestKey: newId() })).status).toBe(201);
  });

  it("a plain member can't count or charge", async () => {
    db.userId = "u1";
    expect((await ask(charge, { ...dues, preview: true })).status).toBe(403);
    expect((await ask(charge, { ...dues, expectedCount: 3 })).status).toBe(403);
    expect(rows(db, "payments")).toHaveLength(0);
  });
});

describe("reminding everyone who owes", () => {
  beforeEach(() => {
    owes("a");
    owes("a", { due_date: "2020-01-01" });
    owes("b");
    // c is late on one charge and has a plan for another.
    owes("c", { due_date: "2020-01-01" });
    rows(db, "payment_plans").push({ id: newId(), payment_id: owes("c"), payments: { org_id: ORG } });
  });
  const choice = { includePaymentPlans: false, sendVia: "both" };

  it("leaves out people on a payment plan, says how many, and how many are late", async () => {
    expect((await ask(remind, { ...choice, preview: true })).json).toMatchObject({ people: 2, late: 1, onPlan: 1 });
  });

  it("sends one message to each person, however many charges they have", async () => {
    expect((await ask(remind, { ...choice, expectedCount: 2 })).json).toMatchObject({ reminded: 2 });
    expect(inApp.sort()).toEqual(["u-a", "u-b"]);
  });

  it("the late count is the number sent when only late people are chosen", async () => {
    expect((await ask(remind, { ...choice, audience: "overdue_only", expectedCount: 1 })).json).toMatchObject({ reminded: 1 });
    expect(inApp).toEqual(["u-a"]);
  });

  it("the full form can still include people on a plan", async () => {
    expect((await ask(remind, { preview: true })).json).toMatchObject({ people: 3, onPlan: 0 });
  });
});
