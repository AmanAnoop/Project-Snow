import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHARGE, createMoneyDb, moneyClient, ORG, rows, seedReadyChapter, type MoneyDb, type Row } from "./04-fake-db";

let db: MoneyDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));

import { GET as roster } from "@/app/api/members/route";
import { openDuesCheckout } from "@/lib/payments/checkout";
import { PretendProvider } from "@/lib/payments/pretend";

const MEMBER = "33333333-3333-4333-8333-333333333333";
const client = () => moneyClient(db) as unknown as SupabaseClient;
/** Due March 10 in New York, where that day ends at 04:00 UTC. */
const BEFORE = new Date("2026-03-11T03:59:59.999Z").getTime();
const AFTER = new Date("2026-03-11T04:00:00Z").getTime();

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  db = createMoneyDb();
  seedReadyChapter(db);
  db.userId = "u-treasurer";
  rows(db, "organizations")[0].timezone = "America/New_York";
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the roster's dues", () => {
  const charge = (extra: Row) => rows(db, "payments").push({ id: `p${rows(db, "payments").length}`, org_id: ORG, member_id: MEMBER, amount: 100, paid_amount: 0, status: "pending", due_date: "2026-03-10", created_at: "2026-02-01T00:00:00Z", ...extra });
  const dues = async (at: number) => {
    vi.setSystemTime(at);
    const res = await roster(new Request(`https://t.test/api/members?org_id=${ORG}&include_payments=1`));
    expect(res.status).toBe(200);
    return (await res.json())[0].dues_summary;
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    db.tables.member_profiles = [{ id: MEMBER, org_id: ORG, user_id: "u-m", full_name: "Pat", email: "p@test.local", membership_status: "active" }];
    db.tables.payments = [];
  });

  it.each(["pending", "partial"])("a %s charge is overdue from the chapter's midnight, before the nightly job", async (status) => {
    charge({ status, paid_amount: status === "partial" ? 40 : 0 });
    const owed = status === "partial" ? 60 : 100;
    expect(await dues(BEFORE)).toMatchObject({ balance: owed, overdue: false });
    expect(await dues(AFTER)).toMatchObject({ balance: owed, overdue: true });
    expect(rows(db, "payments")[0].status).toBe(status);
  });

  it("a balance covered by credit is clear", async () => {
    charge({ paid_amount: 250, status: "paid" });
    charge({ status: "overdue" });
    expect(await dues(AFTER)).toEqual({ amountDue: 200, amountPaid: 250, balance: 0, overdue: false });
  });

  it("a waived charge is not owed", async () => {
    charge({ status: "waived" });
    expect(await dues(AFTER)).toBeNull();
  });

  it("says so when dues can't be read, instead of showing everyone as paid", async () => {
    charge({});
    db.failOn.add("payments.select");
    vi.setSystemTime(AFTER);
    const res = await roster(new Request(`https://t.test/api/members?org_id=${ORG}&include_payments=1`));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Couldn't load dues. Try again.");
  });
});

describe("a payment page opened at midnight", () => {
  const RealDate = Date;
  /** The clock passes midnight just after it has been asked `reads` times. */
  function midnightAfter(reads: number) {
    let left = reads;
    const tick = () => (left-- > 0 ? BEFORE : AFTER);
    vi.stubGlobal("Date", class extends RealDate {
      constructor(...args: unknown[]) { super(...((args.length ? args : [tick()]) as [number])); }
      static now() { return tick(); }
    });
  }

  it("asks for the late fee in the total and the fee together, or in neither", async () => {
    const seen = new Set<string>();
    for (let reads = 0; reads < 30; reads += 1) {
      db = createMoneyDb();
      seedReadyChapter(db);
      rows(db, "organizations")[0].timezone = "America/New_York";
      Object.assign(rows(db, "payments")[0], { amount: 100, paid_amount: 0, status: "pending", due_date: "2026-03-10", late_fee: 25, organizations: { name: "Alpha", timezone: "America/New_York" } });
      const provider = new PretendProvider({ acct_alpha: { chargesEnabled: true, detailsSubmitted: true } });
      midnightAfter(reads);
      const opened = await openDuesCheckout(client(), provider, { paymentId: CHARGE, returnPath: "/payments" });
      vi.unstubAllGlobals();
      expect(opened.ok).toBe(true);
      const page = rows(db, "payment_checkouts")[0];
      seen.add(`${page.amount_cents} ${page.late_fee_cents}`);
    }
    // Wherever midnight falls, the page is one of these two and never a mix.
    expect([...seen].sort()).toEqual(["10000 0", "12500 2500"]);
  });
});
