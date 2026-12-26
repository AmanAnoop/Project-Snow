import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { CHARGE, createMoneyDb, moneyClient, ORG, rows, seedReadyChapter, type MoneyDb } from "./04-fake-db";

// Money routes ask the database what the person may do now, so a membership
// the database no longer accepts is refused whatever its role says.
let db: MoneyDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => moneyClient(db), createServiceClient: async () => moneyClient(db) }));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/payments/provider", () => ({ getPaymentProvider: () => null, loadPaymentProvider: async () => null }));
vi.mock("@/lib/platform-secrets", () => ({ ensurePlatformSecretsLoaded: async () => {}, getPlatformSecretSync: () => undefined }));

import * as budget from "@/app/api/budget/route";
import * as ledger from "@/app/api/budget/ledger/route";
import * as bankStatus from "@/app/api/finance/bank-status/route";
import * as dashboard from "@/app/api/finance/dashboard/route";
import * as launch from "@/app/api/finance/dues/launch-semester/route";
import * as setup from "@/app/api/finance/setup/route";
import * as transactions from "@/app/api/finance/transactions/route";
import * as hardship from "@/app/api/hardship/route";
import * as charges from "@/app/api/payments/route";
import * as handoff from "@/app/api/payments/handoff/route";
import * as lateFee from "@/app/api/payments/late-fee/route";
import * as manual from "@/app/api/payments/manual/route";
import * as mismatches from "@/app/api/payments/mismatches/route";
import * as refund from "@/app/api/payments/refund/route";
import * as rehearsal from "@/app/api/payments/rehearsal/route";
import * as remind from "@/app/api/payments/remind/route";
import * as cardStatus from "@/app/api/payments/status/route";
import * as cardSwitch from "@/app/api/payments/switch/route";
import * as reimbursements from "@/app/api/reimbursements/route";
import * as receiptLink from "@/app/api/reimbursements/signed-url/route";
import * as connect from "@/app/api/stripe/connect/route";

const get = (path = "") => new Request(`https://t.test/api?org_id=${ORG}${path}`);
const send = (body: object, method = "POST") => new Request("https://t.test/api", { method, body: JSON.stringify({ orgId: ORG, ...body }) });
const REQUEST = "66666666-6666-4666-8666-666666666666";
const me = () => rows(db, "org_members").find((m) => m.user_id === "u-me")!;
const as = (role: RoleName) => Object.assign(me(), { role });

beforeEach(() => {
  db = createMoneyDb();
  seedReadyChapter(db);
  rows(db, "org_members").push({ id: "m-me", org_id: ORG, user_id: "u-me", role: "treasurer", status: "active", organizations: { settings: {} } });
  rows(db, "reimbursements").push({ id: REQUEST, org_id: ORG, submitted_by: "u1", receipt_url: `${ORG}/r.pdf`, status: "submitted", amount: 20, created_at: "2026-12-01" });
  db.userId = "u-me";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const MANAGE: Array<[string, () => Promise<Response>]> = [
  ["charge members", () => charges.POST(send({ title: "Dues", amount: 10 }))],
  ["launch semester dues", () => launch.POST(send({ amount: 10 }))],
  ["log a check", () => manual.POST(send({ paymentId: CHARGE, amount: 10, method: "check" }))],
  ["refund", () => refund.POST(send({ paymentId: CHARGE }))],
  ["change a late fee", () => lateFee.POST(send({ paymentId: CHARGE, lateFee: 5 }))],
  ["send reminders", () => remind.POST(send({ preview: true }))],
  ["turn card payments on", () => cardSwitch.POST(send({ mode: "test" }))],
  ["run the $1 test", () => rehearsal.POST(send({ action: "pay" }))],
  ["see payment differences", () => mismatches.GET(get())],
  ["see the handoff", () => handoff.GET(get())],
  ["see the bank status", () => bankStatus.GET(get())],
  ["see the finance dashboard", () => dashboard.GET(get())],
  ["see finance setup", () => setup.GET(get())],
  ["see transactions", () => transactions.GET(get())],
];
// The words, not only the status: "card payments are off" is a 403 too.
const REFUSALS = ["You don't have permission to do this.", "Couldn't check your access. Try again."];
const refused = async (call: () => Promise<Response>) => {
  const answer = await call();
  return [403, 503].includes(answer.status) && REFUSALS.includes((await answer.json()).error);
};

describe.each(MANAGE)("%s", (_name, call) => {
  it("needs the finance permission", async () => {
    for (const role of ["advisor", "secretary", "coach", "travel_coordinator", "general_member"] as const) {
      as(role);
      expect(await refused(call), role).toBe(true);
    }
  });
  it("is refused once the database stops accepting the membership, or can't be asked", async () => {
    me().accessEnded = true;
    expect(await refused(call)).toBe(true);
    me().accessEnded = false;
    db.failOn.add("rpc.has_permission");
    expect(await refused(call)).toBe(true);
    expect(rows(db, "payments")).toHaveLength(1);
    expect(rows(db, "audit_logs")).toHaveLength(0);
  });
  it("is open to every finance officer", async () => {
    for (const role of ["owner", "president", "vice_president", "treasurer"] as const) {
      as(role);
      expect(await refused(call), role).toBe(false);
    }
  });
});

describe("rules that stay narrower than the permission", () => {
  it("hardship requests are not for the vice president", async () => {
    as("vice_president");
    expect((await hardship.GET(get())).status).toBe(403);
    expect((await hardship.PATCH(send({ id: REQUEST, status: "denied" }, "PATCH"))).status).toBe(403);
    as("treasurer");
    expect((await hardship.GET(get())).status).toBe(200);
    me().accessEnded = true;
    expect((await hardship.GET(get())).status).toBe(403);
  });

  it("the Stripe account is for finance officers and the advisor", async () => {
    as("advisor");
    expect((await connect.GET(get())).status).toBe(503); // Allowed in; Stripe is not set up here.
    as("coach");
    expect((await connect.GET(get())).status).toBe(403);
    as("advisor");
    me().accessEnded = true;
    expect((await connect.GET(get())).status).toBe(403);
  });

  it("the president's approval still has to come from the president or owner", async () => {
    Object.assign(rows(db, "reimbursements")[0], { amount: 900, approval_threshold: 250 });
    as("vice_president");
    expect((await reimbursements.PATCH(send({ id: REQUEST, action: "approve", step: "president" }, "PATCH"))).status).toBe(403);
    expect(rows(db, "reimbursements")[0].president_approved_at).toBeUndefined();
  });
});

describe("reading the budget and reimbursements", () => {
  it("the budget is open to people who see payments, and nobody else", async () => {
    for (const [role, status] of [["advisor", 200], ["treasurer", 200], ["travel_coordinator", 403], ["general_member", 403]] as const) {
      as(role);
      expect((await budget.GET(get())).status, role).toBe(status);
      expect((await ledger.GET(get())).status, role).toBe(status);
    }
  });

  it("without the permission a person gets only their own requests, and can't review", async () => {
    expect(await (await reimbursements.GET(get())).json()).toHaveLength(1);
    as("travel_coordinator");
    expect(await (await reimbursements.GET(get())).json()).toHaveLength(0);
    expect((await reimbursements.PATCH(send({ id: REQUEST, action: "reject", reason: "No" }, "PATCH"))).status).toBe(403);
    expect((await reimbursements.DELETE(get(`&id=${REQUEST}`))).status).toBe(403);
    expect(rows(db, "reimbursements")).toHaveLength(1);
  });

  it("a failed permission check is an error, not a shorter list", async () => {
    db.failOn.add("rpc.has_permission");
    expect((await reimbursements.GET(get())).status).toBe(503);
  });

  it("a travel coordinator can't open someone else's receipt", async () => {
    as("travel_coordinator");
    expect((await receiptLink.GET(get(`&reimbursement_id=${REQUEST}`))).ok).toBe(false);
  });
});

it("card setup steps are shown only to finance officers", async () => {
  expect(await (await cardStatus.GET(get())).json()).toHaveProperty("chapterMode");
  me().accessEnded = true;
  expect(await (await cardStatus.GET(get())).json()).not.toHaveProperty("chapterMode");
});
