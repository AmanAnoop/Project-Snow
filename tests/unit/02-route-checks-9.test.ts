import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
const told = vi.hoisted(() => ({ asked: [] as unknown[], sent: [] as string[], gifts: 0 }));
vi.mock("@/lib/supabase/server", () => {
  const client = (kind: "user" | "service") => {
    const c = fakeClient(db, kind);
    return { ...c, rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "record_offline_donation") { told.gifts += 1; return { data: { status: "recorded", donation_id: "d1", raised: 5 }, error: null }; }
      return c.rpc(fn, args);
    } };
  };
  return { createClient: async () => client("user"), createServiceClient: async () => client("service") };
});
vi.mock("@/lib/notifications", () => ({
  createNotification: async (_s: unknown, p: { userId: string }) => { told.sent.push(p.userId); return { error: null }; },
  notify: async (n: { to: unknown }) => { told.asked.push(n.to); return { recipients: 1 }; },
  resolveNotifyRecipients: async (_s: unknown, _o: string, to: unknown) => { told.asked.push(to); return (to as { permission: string }).permission === "manage_housing" ? ["u1", "u-manager", "u-seat"] : ["u1", "u-manager", "u-secretary"]; },
}));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/org-time-zone", () => ({ loadOrgTimeZone: async () => "America/New_York" }));

import * as help from "@/app/api/hardship/route";
import * as repairs from "@/app/api/housing/maintenance/route";
import { POST as gift } from "@/app/api/philanthropy/donate/route";

const ID = "22222222-2222-4222-8222-222222222222";
const ROOM = "33333333-3333-4333-8333-333333333333";
function reset(): FakeDb {
  told.asked = []; told.sent = []; told.gifts = 0;
  db = createFakeDb();
  db.tables = {
    organizations: [{ id: ORG, settings: {} }],
    maintenance_requests: [{ id: ID, org_id: ORG, status: "open", submitted_by: "u2", description: "Leak" }],
    hardship_requests: [{ id: ID, org_id: ORG, user_id: "u2", member_id: null, status: "pending", reason: "x", member_profiles: { full_name: "Sam" } }],
    philanthropy_campaigns: [{ id: ID, org_id: ORG, is_active: true }],
    housing_assignments: [],
  };
  return db;
}
beforeEach(() => { reset(); });

/** The roles these let in before, when each route kept its own list. */
const officers: RoleName[] = ["owner", "president", "vice_president", "treasurer", "secretary", "social_chair", "recruitment_chair", "risk_manager", "philanthropy_chair", "alumni_chair", "nme_chair", "standards_chair", "pr_chair", "advisor", "captain", "co_captain", "coach", "travel_coordinator", "equipment_manager", "safety_officer"];
const finance: RoleName[] = ["owner", "president", "treasurer"];
const recordGift = () => gift(request("POST", { campaignId: ID, amount: 5 }));

const routes: RouteAccess[] = [
  { name: "move a repair request", roles: officers, seats: ["handle_repairs", "manage_housing"], writes: ["maintenance_requests"], call: () => repairs.PATCH(request("PATCH", { orgId: ORG, id: ID, status: "in_progress" })) },
  { name: "see requests for help with dues", roles: finance, seats: ["review_dues_help"], call: () => help.GET(request("GET", undefined, `?org_id=${ORG}`)) },
  { name: "decide a request for help with dues", roles: finance, seats: ["review_dues_help"], writes: ["hardship_requests"], call: () => help.PATCH(request("PATCH", { orgId: ORG, id: ID, status: "denied" })) },
  { name: "record a cash gift", roles: ["owner", "president", "vice_president", "treasurer", "philanthropy_chair"], seats: ["record_gifts"], call: recordGift },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

it("a refused person records no gift", async () => {
  signInAs(db, "general_member");
  expect((await recordGift()).status).toBe(403);
  expect(told.gifts).toBe(0);
});

it("a request for help tells only the people who decide", async () => {
  signInAs(db, "general_member");
  expect((await help.POST(request("POST", { orgId: ORG, reason: "Lost my job" }))).status).toBe(201);
  expect(told.asked).toEqual([{ permission: "review_dues_help" }]);
});

describe("filing a repair request", () => {
  const file = (roomId?: string) => repairs.POST(request("POST", { orgId: ORG, description: "Broken window", roomId }));
  it("tells the people who run the house, but not the person who filed it", async () => {
    signInAs(db, "general_member");
    expect((await file()).status).toBe(201);
    // A housing seat alone, or an officer who doesn't run the house, isn't told.
    expect(told.sent).toEqual(["u-manager"]);
  });
  it("for a room they don't live in is only for those who handle repairs", async () => {
    const may: string[] = [];
    for (const role of ALL_ROLES) {
      signInAs(reset(), role);
      if ((await file(ROOM)).status === 201) may.push(role);
      else expect(writesTo(db, "maintenance_requests")).toEqual([]);
    }
    expect(may.sort()).toEqual([...officers].sort());
    signInAs(reset(), "general_member");
    // A housing seat reads and moves requests. Filing for someone else's room isn't part of it.
    db.seats = ["manage_housing"];
    expect((await file(ROOM)).status).toBe(403);
  });
});
