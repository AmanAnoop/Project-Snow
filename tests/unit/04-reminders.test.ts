import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMoneyDb, moneyClient, newId, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
const inApp: Array<{ userId: string; body: string }> = [];
const emails: string[] = [];
const texts: string[] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => moneyClient(db),
  createServiceClient: async () => moneyClient(db),
}));
vi.mock("@/lib/notifications", () => ({
  createNotification: async (_s: unknown, p: { userId: string; body: string }) => { inApp.push({ userId: p.userId, body: p.body }); return { error: null }; },
}));
vi.mock("@/lib/email", () => ({
  sendBulkEmail: async (o: { to: string[] }) => { emails.push(...o.to); return { sent: o.to.length, failed: 0, mode: "log" }; },
  textToHtml: (t: string) => t,
}));
vi.mock("@/lib/twilio", () => ({ sendSms: async (to: string) => { texts.push(to); return { sid: "SM1", status: "queued" }; } }));
vi.mock("@/lib/sms-branding", () => ({ getOrgSmsDisplayName: async () => "Alpha" }));

import { POST } from "@/app/api/payments/remind/route";

const remind = async (body: Record<string, unknown>) => {
  const res = await POST(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) }));
  return { status: res.status, json: await res.json() };
};
const charge = (memberId: string, amount: number, extra: Record<string, unknown> = {}) =>
  rows(db, "payments").push({ id: newId(), org_id: ORG, member_id: memberId, amount, paid_amount: 0, status: "pending", due_date: "2099-02-01", late_fee: 0, ...extra });

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  inApp.length = emails.length = texts.length = 0;
  // Sam owes on three charges; Ali owes on one and has no sign-in.
  charge("p1", 25);
  charge("p1", 10);
  rows(db, "member_profiles").push({ id: "p2", org_id: ORG, user_id: null, full_name: "Ali Cruz", email: "ali@test.local", phone: "5551230002", membership_status: "active" });
  charge("p2", 40);
});

describe("dues reminders", () => {
  it("a member without finance permission can't send or count reminders", async () => {
    db.userId = "u1";
    expect((await remind({ preview: true })).status).toBe(403);
    expect((await remind({ expectedCount: 2 })).status).toBe(403);
    expect(inApp).toHaveLength(0);
    expect(rows(db, "audit_logs")).toHaveLength(0);
  });

  it("shows the exact count first and sends nothing while doing it", async () => {
    const { json } = await remind({ preview: true, sendVia: "both" });
    expect(json).toMatchObject({ people: 2, inApp: 1, email: 2 });
    expect([...inApp, ...emails, ...texts]).toHaveLength(0);
  });

  it("one message per member, with everything they owe added up", async () => {
    const { json } = await remind({ sendVia: "both", expectedCount: 2, body: "Hi [First Name], you owe $[Amount]." });
    expect(json).toMatchObject({ reminded: 2 });
    expect(inApp).toEqual([{ userId: "u1", body: "Hi Sam, you owe $135.00." }]);
    expect(emails.sort()).toEqual(["ali@test.local", "sam@test.local"]);
  });

  it("refuses to send when the count was not shown or has changed since", async () => {
    expect((await remind({ sendVia: "both" })).status).toBe(400);
    const changed = await remind({ sendVia: "both", expectedCount: 1 });
    expect(changed.status).toBe(409);
    expect(changed.json.people).toBe(2);
    expect([...inApp, ...emails]).toHaveLength(0);
  });

  it("leaves people who opted out of texts out of the count and the send", async () => {
    rows(db, "sms_opt_outs").push({ id: "o1", phone: "+15551230001" });
    expect((await remind({ preview: true, sendVia: "sms" })).json).toMatchObject({ people: 1, text: 1, optedOut: 1 });
    await remind({ sendVia: "sms", expectedCount: 1 });
    expect(texts).toEqual(["5551230002"]);
  });

  it("writes down who sent it and the words, before sending", async () => {
    await remind({ sendVia: "email", expectedCount: 2, body: "Pay up, [First Name]" });
    expect(rows(db, "audit_logs")[0]).toMatchObject({
      org_id: ORG, actor_id: "u-treasurer", action: "payment_reminders_sent", metadata: { count: 2, message: "Pay up, [First Name]", send_via: "email" },
    });
  });

  it("sends nothing when the record of who sent it can't be saved", async () => {
    db.failOn.add("audit_logs.insert");
    expect((await remind({ sendVia: "email", expectedCount: 2 })).status).toBe(500);
    expect(emails).toHaveLength(0);
  });

  it("skips a member whose bank payment is still processing", async () => {
    for (const p of rows(db, "payments").filter((r) => r.member_id === "p2")) {
      rows(db, "payment_checkouts").push({ id: newId(), org_id: ORG, payment_id: p.id, status: "processing" });
    }
    expect((await remind({ preview: true, sendVia: "email" })).json).toMatchObject({ people: 1 });
  });

  it("reaches members past the first 1,000 charges", async () => {
    for (let i = 0; i < 1100; i += 1) {
      rows(db, "member_profiles").push({ id: `x${i}`, org_id: ORG, user_id: `ux${i}`, full_name: `M ${i}`, email: null, phone: null });
      charge(`x${i}`, 5);
    }
    expect((await remind({ preview: true, sendVia: "in_app" })).json).toMatchObject({ people: 1101 });
  });
});
