import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: vi.fn() }));
import { POST } from "@/app/api/reimbursements/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const KEY = "22222222-2222-4222-8222-222222222222";
const OTHER_KEY = "33333333-3333-4333-8333-333333333333";
const RECEIPT = `${ORG}/receipts/a.jpg`;

const send = (fields: Record<string, unknown> = {}) => POST(new Request("https://t.test/api/reimbursements", {
  method: "POST",
  body: JSON.stringify({ orgId: ORG, amount: "24.50", category: "Other", description: "Tape", client_key: KEY, ...fields }),
}));

beforeEach(() => {
  db = createFakeDb();
  // The unique index of migration 301.
  db.unique = { reimbursements: ["org_id", "submitted_by", "client_key"] };
  db.tables.org_members = [{ org_id: ORG, user_id: "u1", role: "general_member", status: "active" }];
  db.tables.profiles = [{ id: "u1", full_name: "Sam" }];
});

describe("a reimbursement request sent again (#294)", () => {
  it("is saved once, and the retry is answered with the first one", async () => {
    const first = await send();
    expect(first.status).toBe(201);
    const again = await send();
    expect(again.status).toBe(200);
    expect((await again.json()).id).toBe((await first.json()).id);
    expect(db.tables.reimbursements).toHaveLength(1);
    expect(writesTo(db, "audit_logs")).toHaveLength(1);
  });

  it("is still one when the retry sends the same receipt", async () => {
    await send({ receiptUrl: RECEIPT });
    expect((await send({ receiptUrl: RECEIPT })).status).toBe(200);
    expect(db.tables.reimbursements).toHaveLength(1);
  });

  it.each([["replaced", `${ORG}/receipts/b.jpg`], ["removed", null]])("says so when the receipt was %s after a lost answer, and keeps the first", async (_how, receiptUrl) => {
    await send({ receiptUrl: RECEIPT });
    const again = await send({ receiptUrl });
    expect(again.status).toBe(409);
    expect((await again.json()).error).toContain("already sent for $24.50");
    expect(db.tables.reimbursements.map((r) => r.receipt_url)).toEqual([RECEIPT]);
  });

  it.each([
    ["the amount", { amount: "42.50" }],
    ["what it was for", { description: "Tape and glue" }],
    ["a receipt that wasn't there before", { receiptUrl: RECEIPT }],
  ])("says so when %s changed between tries, and keeps the first", async (_what, change) => {
    await send();
    const again = await send(change);
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("This was already sent for $24.50, before your last change. Check it in your requests.");
    expect(db.tables.reimbursements).toHaveLength(1);
  });

  it("is a new request with a new key, or from a screen that sends none", async () => {
    await send();
    expect((await send({ client_key: OTHER_KEY })).status).toBe(201);
    expect((await send({ client_key: undefined })).status).toBe(201);
    expect((await send({ client_key: undefined })).status).toBe(201);
    expect(db.tables.reimbursements).toHaveLength(4);
  });

  it("refuses a key that isn't one, before saving anything", async () => {
    expect((await send({ client_key: "again" })).status).toBe(400);
    expect(db.tables.reimbursements ?? []).toHaveLength(0);
  });

  it("answers a database failure in plain words", async () => {
    db.failOn.add("reimbursements.insert");
    const res = await send();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("The request wasn't sent. Try again.");
  });
});
