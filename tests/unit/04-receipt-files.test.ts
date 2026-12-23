import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMoneyDb, moneyClient, ORG, ORG2, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

let db: MoneyDb;
const signed: string[] = [];
const REQUEST = "55555555-5555-4555-8555-555555555555";
const FILE = `${ORG}/receipts/77777777-7777-4777-8777-777777777777.pdf`;
const client = () => ({
  ...moneyClient(db),
  storage: { from: () => ({ createSignedUrl: async (path: string) => { signed.push(path); return { data: { signedUrl: `https://signed.test/${path}` }, error: null }; } }) },
});
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client(), createServiceClient: async () => client() }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));

import { GET as open } from "@/app/api/reimbursements/signed-url/route";
import { POST as submit, PATCH as change } from "@/app/api/reimbursements/route";

const openReceipt = async () => {
  const res = await open(new Request(`https://t.test/api?org_id=${ORG}&reimbursement_id=${REQUEST}`));
  return { status: res.status, json: await res.json() };
};
const send = (receiptUrl: string | null) => submit(new Request("https://t.test/api", {
  method: "POST", body: JSON.stringify({ orgId: ORG, amount: 20, category: "Other", description: "Tape", receiptUrl }),
}));

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  signed.length = 0;
  db.tables.reimbursements = [{ id: REQUEST, org_id: ORG, submitted_by: "u1", receipt_url: FILE, status: "submitted", amount: 20 }];
  rows(db, "org_members").push({ id: "m9", org_id: ORG, user_id: "u-other", role: "general_member", status: "active", organizations: { settings: {} } });
});

describe("opening a receipt", () => {
  it("works for the treasurer and for the person who asked for the money", async () => {
    for (const who of ["u-treasurer", "u1"]) {
      db.userId = who;
      expect((await openReceipt()).json.url).toBe(`https://signed.test/${FILE}`);
    }
  });

  it("is refused for another member", async () => {
    db.userId = "u-other";
    expect((await openReceipt()).status).toBe(403);
    expect(signed).toHaveLength(0);
  });

  it("still opens older requests that saved a full link", async () => {
    rows(db, "reimbursements")[0].receipt_url = `https://x.supabase.co/storage/v1/object/public/receipts/${FILE}`;
    expect((await openReceipt()).json.url).toBe(`https://signed.test/${FILE}`);
  });

  it("never sends someone to an outside address or another chapter's file", async () => {
    for (const stored of ["https://evil.test/receipt.pdf", `${ORG2}/receipts/a.pdf`]) {
      rows(db, "reimbursements")[0].receipt_url = stored;
      const { status, json } = await openReceipt();
      expect(status).toBe(404);
      expect(json.url).toBeUndefined();
    }
  });
});

describe("saving a receipt", () => {
  it("keeps the file's place, not a link", async () => {
    expect((await send(FILE)).status).toBe(201);
    expect(rows(db, "reimbursements")[1].receipt_url).toBe(FILE);
  });

  it("refuses an outside address or another chapter's file", async () => {
    expect((await send("https://evil.test/a.pdf")).status).toBe(400);
    expect((await send(`${ORG2}/receipts/a.pdf`)).status).toBe(400);
    const patch = await change(new Request("https://t.test/api", { method: "PATCH", body: JSON.stringify({ id: REQUEST, action: "attach_receipt", receiptUrl: "https://evil.test/a.pdf" }) }));
    expect(patch.status).toBe(400);
    expect(rows(db, "reimbursements")[0].receipt_url).toBe(FILE);
  });
});
