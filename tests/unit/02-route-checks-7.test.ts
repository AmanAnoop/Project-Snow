import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
/** The house's own database steps have their own tests. */
const house = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const client = fakeClient(db, "user");
    return {
      ...client,
      rpc: async (fn: string, args: Record<string, unknown>) => {
        if (fn === "save_housing_stay") { house.calls.push(fn); return { data: "stay", error: null }; }
        if (fn === "place_housing_room") { house.calls.push(fn); return { data: { status: "saved", revision: 2 }, error: null }; }
        return client.rpc(fn, args);
      },
    };
  },
  createServiceClient: async () => fakeClient(db, "service"),
}));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/activity", () => ({ logActivity: async () => {} }));
vi.mock("@/lib/org-time-zone", () => ({ loadOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
vi.mock("@/lib/board/access", () => ({ houseBuilderEnabled: async () => true }));
vi.mock("@/lib/platform-secrets", () => ({ ensurePlatformSecretsLoaded: async () => {} }));
vi.mock("@/lib/stripe-connect", () => ({
  isStripeConnectEnabled: () => true,
  getConnectAccountStatus: async () => ({ chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirements: [] }),
  createConnectOnboardingLink: async () => "https://stripe.test/form",
  createExpressConnectAccount: async () => ({ id: "acct_new" }),
}));
vi.mock("@/lib/stripe-connect-sync", () => ({ syncOrgStripeConnectSettings: async () => ({ chargesEnabled: true, detailsSubmitted: true }) }));
vi.mock("@/lib/supabase/paging", () => ({ fetchAllRows: async (build: () => PromiseLike<{ data: unknown[] | null; error: unknown }>) => build() }));

import * as signers from "@/app/api/forms/[formId]/signers/route";
import * as signerCounts from "@/app/api/forms/signers/route";
import * as answers from "@/app/api/forms/responses/route";
import * as stays from "@/app/api/housing/assignments/route";
import * as layout from "@/app/api/housing/layout/route";
import * as rent from "@/app/api/housing/rent-charges/route";
import * as card from "@/app/api/stripe/connect/route";
import * as cardSync from "@/app/api/stripe/connect/sync/route";

const FORM = "22222222-2222-4222-8222-222222222222";
const ROOM = "33333333-3333-4333-8333-333333333333";
const MEMBER = "44444444-4444-4444-8444-444444444444";
const STAY = "55555555-5555-4555-8555-555555555555";
function reset(): FakeDb {
  house.calls = [];
  db = createFakeDb();
  db.tables = {
    organizations: [{ id: ORG, settings: {}, stripe_account_id: "acct_1", contact_email: "a@b.test" }],
    member_profiles: [
      { id: MEMBER, org_id: ORG, user_id: "u2", full_name: "Signed", email: "s@b.test", membership_status: "active" },
      { id: "m3", org_id: ORG, user_id: "u3", full_name: "Missing", email: "m@b.test", membership_status: "active" },
    ],
    forms: [{ id: FORM, org_id: ORG, title: "Waiver", fields: [], is_required: true, event_id: null, due_date: null }],
    form_responses: [{ id: "r1", form_id: FORM, member_id: MEMBER, responses: {}, submitted_at: "2027-01-02" }],
    housing_rooms: [{ id: ROOM, org_id: ORG, room_number: "1", capacity: 2, monthly_rent: 500 }],
    housing_assignments: [{ id: STAY, room_id: ROOM, member_id: "m3", move_in: "2026-01-01", move_out: "2026-05-31", rent_amount: null, rent_period: "monthly", housing_rooms: { room_number: "1", monthly_rent: 500, org_id: ORG } }],
    housing_layouts: [{ id: "l1", org_id: ORG, template: "two_story", floors: 2, cols: 12, rows: 8, revision: 1 }],
    housing_room_spots: [],
  };
  return db;
}
beforeEach(() => { reset(); });

/** The roles these routes let in before, when they went by the role alone. */
const formRoles: RoleName[] = ["owner", "president", "vice_president", "treasurer", "secretary", "risk_manager", "philanthropy_chair", "nme_chair", "advisor", "captain"];
const houseRoles: RoleName[] = ["owner", "president", "vice_president", "treasurer"];
const formSeats: RouteAccess["seats"] = ["manage_forms", "manage_org_settings", "manage_documents"];
const q = `?org_id=${ORG}`;
const params = { params: Promise.resolve({ formId: FORM }) };
const term = { start: "2027-01-01", end: "2027-01-31", label: "January 2027" };

const routes: RouteAccess[] = [
  { name: "see who signed a form", roles: formRoles, seats: formSeats, call: () => signers.GET(request("GET", undefined, q), params) },
  { name: "remind people to sign", roles: formRoles, seats: formSeats, call: () => signers.POST(request("POST", { orgId: ORG }), params) },
  { name: "see how many signed each form", roles: formRoles, seats: formSeats, call: () => signerCounts.GET(request("GET", undefined, q)) },
  { name: "download form answers", roles: formRoles, seats: formSeats, call: () => answers.GET(request("GET", undefined, `${q}&form_id=${FORM}&export=csv`)) },
  { name: "remove a room assignment", roles: houseRoles, seats: ["manage_housing"], writes: ["housing_assignments"], call: () => stays.DELETE(request("DELETE", undefined, `${q}&id=${STAY}`)) },
  { name: "assign a room", roles: houseRoles, seats: ["manage_housing"], call: () => stays.POST(request("POST", { orgId: ORG, roomId: ROOM, memberId: MEMBER, moveIn: "2027-01-01" })) },
  { name: "change a room assignment", roles: houseRoles, seats: ["manage_housing"], call: () => stays.PATCH(request("PATCH", { orgId: ORG, id: STAY, depositPaid: true })) },
  { name: "change the drawn house", roles: houseRoles, seats: ["manage_housing"], writes: ["housing_layouts"], call: () => layout.PUT(request("PUT", { orgId: ORG, template: "two_story", floors: 2, cols: 12, rows: 9, expectedRevision: 1 })) },
  { name: "move a room on the drawing", roles: houseRoles, seats: ["manage_housing"], call: () => layout.POST(request("POST", { orgId: ORG, roomId: ROOM, expectedRevision: 1, box: null })) },
  // Money: no seat can hold these two.
  { name: "post rent", roles: houseRoles, seats: ["manage_payments"], call: () => rent.POST(request("POST", { orgId: ORG, term, preview: true })) },
  { name: "see the card setup", roles: [...houseRoles, "advisor"], seats: ["view_payments"], call: () => card.GET(request("GET", undefined, q)) },
  { name: "open the card setup", roles: [...houseRoles, "advisor"], seats: ["view_payments"], call: () => card.POST(request("POST", { orgId: ORG })) },
  { name: "refresh the card setup", roles: [...houseRoles, "advisor"], seats: ["view_payments"], writes: ["audit_logs"], call: () => cardSync.POST(request("POST", { orgId: ORG })) },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

describe("a forms seat that can't read the answers yet", () => {
  beforeEach(() => {
    signInAs(db, "general_member");
    db.seats = ["manage_documents"];
    db.hidden = ["form_responses"];
  });

  it("still sees who signed, so nobody is reminded by mistake", async () => {
    const report = await (await signers.GET(request("GET", undefined, q), params)).json();
    expect(report.signed.map((s: { name?: string; full_name?: string }) => s.full_name ?? s.name)).toEqual(["Signed"]);
    expect((await (await signers.POST(request("POST", { orgId: ORG }), params)).json()).reminded).toBe(1);
    expect((await (await signerCounts.GET(request("GET", undefined, q))).json()).forms[FORM]).toMatchObject({ signed: 1, notSigned: 1 });
  });

  it("isn't handed a file with answers missing", async () => {
    const res = await answers.GET(request("GET", undefined, `${q}&form_id=${FORM}&export=csv`));
    expect(res.status).toBe(403);
    expect(res.headers.get("content-type")).toContain("json");
  });
});

it("reminds nobody when it can't read who signed", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  signInAs(db, "president");
  db.failOn.add("form_responses.select");
  expect((await signers.POST(request("POST", { orgId: ORG }), params)).status).toBe(500);
});

it("says who may edit the drawn house, by role or seat", async () => {
  const canEdit = async () => (await (await layout.GET(request("GET", undefined, q))).json()).canEdit;
  const editors: RoleName[] = [];
  for (const role of ALL_ROLES) { signInAs(reset(), role); if (await canEdit()) editors.push(role); }
  expect(editors.sort()).toEqual([...houseRoles].sort());
  signInAs(reset(), "general_member");
  db.seats = ["manage_housing"];
  expect(await canEdit()).toBe(true);
  db.failOn.add("rpc.has_permission");
  expect((await layout.GET(request("GET", undefined, q))).status).toBe(503);
});

it("a housing seat runs rooms but never charges rent", async () => {
  signInAs(db, "general_member");
  db.seats = ["manage_housing"];
  expect((await stays.PATCH(request("PATCH", { orgId: ORG, id: STAY, depositPaid: true }))).status).toBeLessThan(400);
  expect((await rent.POST(request("POST", { orgId: ORG, term }))).status).toBe(403);
  expect(writesTo(db, "payments")).toEqual([]);
});
