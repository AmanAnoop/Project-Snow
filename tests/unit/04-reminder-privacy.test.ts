import { beforeEach, describe, expect, it, vi } from "vitest";
import { MEMBER_PRIVATE_COLUMNS } from "@/lib/member-filters";
import { createMoneyDb, moneyClient, newId, ORG, ORG2, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

// Migration 218: phone numbers are readable only with the server's own key.
// The two clients are kept apart here so a test can see which one read what.
let db: MoneyDb;
let hidden: Set<string>;
let reads: Array<{ by: "person" | "server"; table: string; columns: string; ids?: unknown[] }>;
const texts: string[] = [];

function client(by: "person" | "server") {
  // The person's client sees only the charges the database lets them see.
  const seen: MoneyDb = by === "server" ? db
    : { ...db, tables: { ...db.tables, payments: rows(db, "payments").filter((p) => !hidden.has(String(p.id))) } };
  const real = moneyClient(seen);
  return {
    ...real,
    from(table: string) {
      const query = real.from(table);
      const read: (typeof reads)[number] = { by, table, columns: "" };
      const { select, in: within } = query;
      query.select = (columns?: string, options?: { count?: string }) => { read.columns = columns ?? "*"; reads.push(read); return select(columns, options); };
      query.in = (column: string, values: unknown[]) => { if (column === "id") read.ids = values; return within(column, values); };
      return query;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => client("person"),
  createServiceClient: async () => client("server"),
}));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/email", () => ({ sendBulkEmail: async (o: { to: string[] }) => ({ sent: o.to.length }), textToHtml: (t: string) => t }));
vi.mock("@/lib/twilio", () => ({ sendSms: async (to: string) => { texts.push(to); return { sid: "SM1" }; } }));
vi.mock("@/lib/sms-branding", () => ({ getOrgSmsDisplayName: async () => "Alpha" }));

import { POST } from "@/app/api/payments/remind/route";

const remind = async (body: Record<string, unknown>) => {
  const res = await POST(new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) }));
  return { status: res.status, json: await res.json() };
};
const isPrivate = (columns: string) => columns.includes("*") || MEMBER_PRIVATE_COLUMNS.some((c) => columns.split(/[\s,()]+/).includes(c));
const phoneReads = () => reads.filter((r) => r.table === "member_profiles" && isPrivate(r.columns));
const addMember = (id: string, org: string, phone: string) =>
  rows(db, "member_profiles").push({ id, org_id: org, user_id: `u-${id}`, full_name: `Member ${id}`, email: `${id}@test.local`, phone, membership_status: "active" });
const addCharge = (memberId: string, org = ORG) => {
  const id = newId();
  rows(db, "payments").push({ id, org_id: org, member_id: memberId, amount: 40, paid_amount: 0, status: "pending", due_date: "2099-02-01", late_fee: 0 });
  return id;
};

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  hidden = new Set();
  reads = [];
  texts.length = 0;
  addMember("p2", ORG, "5551230002");
  addMember("owes-nothing", ORG, "5551230003");
  addMember("beta", ORG2, "5551230009");
  addCharge("beta", ORG2);
});

describe("private phone numbers in dues reminders", () => {
  it("are not read at all unless a text is being sent", async () => {
    await remind({ preview: true, sendVia: "both" });
    await remind({ preview: true, sendVia: "in_app" });
    expect(reads.some((r) => r.table === "member_profiles")).toBe(true);
    expect(phoneReads()).toEqual([]);
  });

  it("are read by the server, only for the people being reminded", async () => {
    addCharge("p2");
    expect((await remind({ preview: true, sendVia: "sms" })).json).toMatchObject({ people: 2, text: 2 });
    expect(phoneReads().map((r) => r.by)).toEqual(["server"]);
    expect([...phoneReads()[0].ids!].sort()).toEqual(["p1", "p2"]);
  });

  it("are never asked for by someone without the finance permission", async () => {
    db.userId = "u1";
    expect((await remind({ preview: true, sendVia: "sms" })).status).toBe(403);
    expect(phoneReads()).toEqual([]);
  });

  it("stop the send when they can't be read, instead of quietly skipping people", async () => {
    db.failOn.add("member_profiles.select");
    expect((await remind({ sendVia: "sms", expectedCount: 1 })).status).toBe(500);
    expect(texts).toEqual([]);
  });
});

describe("whose charges a reminder covers", () => {
  it("only those the database lets the sender see", async () => {
    hidden.add(addCharge("p2"));
    expect((await remind({ preview: true, sendVia: "sms" })).json).toMatchObject({ people: 1 });
    await remind({ sendVia: "sms", expectedCount: 1 });
    expect(texts).toEqual(["5551230001"]);
  });
});
