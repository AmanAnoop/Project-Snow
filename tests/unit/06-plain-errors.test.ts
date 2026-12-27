import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, request, signInAs } from "./02-route-access";

/** Folders where no route hands a person the database's own words. Add yours when it is done (#331). */
const DONE = ["budget", "cron", "finance", "hardship", "payments", "philanthropy", "plaid", "ready", "reimbursements", "stripe", "university-admin", "webhooks"];
const RAW = /error:\s*(?:\w+\.)*\w*(?:err|error)\w*\??\.message|error:\s*(?:msg|message)\b|\$\{(?:\w+\.)*\w*(?:err|error)\w*\??\.message/i;

function routes(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return routes(path);
    return name === "route.ts" ? [path] : [];
  });
}

describe("no raw database errors", () => {
  it.each(DONE)("app/api/%s", (folder) => {
    const found = routes(join(process.cwd(), "app/api", folder)).flatMap((path) =>
      readFileSync(path, "utf8").split("\n").flatMap((line, i) => (RAW.test(line) ? [`${path}:${i + 1} ${line.trim()}`] : [])));
    expect(found).toEqual([]);
  });

  it("the check sees the ways a raw error gets out", () => {
    for (const line of ["{ error: error.message }", "{ error: res.error?.message }", "{ error: planErr.message }", "{ error: message }", "`Failed: ${err.message}`"]) expect(line).toMatch(RAW);
    for (const line of ['{ error: "Budget not found" }', "{ error: result.error }", "dbError(error, { where })"]) expect(line).not.toMatch(RAW);
  });
});

let db: FakeDb;
/** What the database says when it fails: names of tables and rules nobody should see. */
let failure: { code?: string; message: string };
vi.mock("@/lib/supabase/server", () => {
  const failing = (client: "user" | "service") => {
    const real = fakeClient(db, client);
    const from = (table: string) => {
      const query = real.from(table) as Record<string, unknown> & { then: (done: (r: unknown) => unknown) => unknown };
      const swap = (r: { error: unknown }) => (r.error ? { ...r, error: failure } : r);
      const { then, single, maybeSingle } = query as unknown as { then: (d: (r: { error: unknown }) => unknown) => Promise<unknown>; single: () => Promise<{ error: unknown }>; maybeSingle: () => Promise<{ error: unknown }> };
      query.then = (done) => then((r) => done(swap(r)));
      query.single = async () => swap(await single());
      query.maybeSingle = async () => swap(await maybeSingle());
      return query;
    };
    return { ...real, from };
  };
  return { createClient: async () => failing("user"), createServiceClient: async () => failing("service") };
});
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));

import * as budget from "@/app/api/budget/route";
import * as reimbursements from "@/app/api/reimbursements/route";

const ID = "22222222-2222-4222-8222-222222222222";
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  db = createFakeDb();
  db.tables = {
    budgets: [{ id: ID, org_id: ORG, budget_lines: [] }],
    reimbursements: [{ id: ID, org_id: ORG, submitted_by: "someone", status: "submitted", amount: 20, approval_threshold: 250, receipt_url: "r.jpg" }],
  };
  signInAs(db, "treasurer");
  failure = { code: "XX000", message: 'relation "budgets_v2" does not exist' };
});

describe("when the database fails", () => {
  const removeBudget = () => budget.DELETE(request("DELETE", undefined, `?org_id=${ORG}&budget_id=${ID}`));
  const approve = () => reimbursements.PATCH(request("PATCH", { id: ID, orgId: ORG, action: "approve" }));

  it("a person gets a plain sentence and the log gets the detail", async () => {
    db.failOn.add("budgets.delete");
    const res = await removeBudget();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Something went wrong. Try again.");
    expect(JSON.stringify(logged.mock.calls)).toContain("budgets_v2");
  });

  it("a rule written for people is still shown", async () => {
    db.failOn.add("reimbursements.update");
    failure = { code: "42501", message: "Treasurer and president approvals must come from two different people." };
    const res = await approve();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(failure.message);
  });

  it("the database's own refusal is not", async () => {
    db.failOn.add("reimbursements.update");
    failure = { code: "42501", message: 'new row violates row-level security policy for table "reimbursements"' };
    const res = await approve();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("You don't have permission to do this.");
  });
});
