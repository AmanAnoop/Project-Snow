import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));

import * as equipment from "@/app/api/equipment/route";
import * as injuries from "@/app/api/injuries/route";
import * as trip from "@/app/api/sports/travel/[tripId]/route";
import * as tripCosts from "@/app/api/sports/travel/[tripId]/costs/route";
import * as tripRoster from "@/app/api/sports/travel/[tripId]/roster/route";
import * as tryouts from "@/app/api/sports/tryouts/route";
import * as waivers from "@/app/api/waivers/route";

const TEAM = { type: "club_sports" };
const params = { params: Promise.resolve({ tripId: "trip1" }) };

function reset(): FakeDb {
  db = createFakeDb();
  db.tables = {
    member_profiles: [
      { id: "mine", org_id: ORG, user_id: "u1", full_name: "Me" },
      { id: "theirs", org_id: ORG, user_id: "u2", full_name: "Test Player" },
    ],
    organizations: [{ id: ORG, settings: {} }],
    sports_equipment: [{ id: "eq1", org_id: ORG, quantity_available: 0 }],
    sports_equipment_assignments: [{ id: "as1", equipment_id: "eq1", member_id: "theirs", returned_at: null }],
    sports_injuries: [{ id: "inj1", org_id: ORG, member_id: "theirs", is_cleared: false }],
    sports_travel_roster: [{ id: "r1", trip_id: "trip1", member_id: "theirs", confirmed: false }],
    sports_travel_trips: [{ id: "trip1", org_id: ORG, status: "planning" }],
    sports_tryouts: [{ id: "try1", org_id: ORG, candidate_name: "Test Candidate" }],
    sports_waivers: [{ id: "w1", org_id: ORG, member_id: "theirs", waiver_type: "liability" }],
  };
  return db;
}
beforeEach(() => { reset(); });

const rosterEditors: RoleName[] = ["owner", "president", "vice_president", "secretary", "captain", "co_captain", "coach"];
const travelers: RoleName[] = ["owner", "president", "captain", "co_captain", "travel_coordinator"];
const medical: RoleName[] = ["owner", "president", "advisor", "captain", "co_captain", "coach", "safety_officer"];
const membersOnly: RoleName[] = ["general_member", "alumni", "parent", "player"];
/** Changed by this task: tryout coordinators run tryouts, as decided on the release plan. */
const tryoutOfficers: RoleName[] = [...rosterEditors, "tryout_coordinator"];

const routes: RouteAccess[] = [
  {
    name: "read everyone's waivers", roles: ALL_ROLES.filter((r) => !membersOnly.includes(r)), seats: ["view_reports", "edit_roster"],
    call: () => waivers.GET(request("GET", undefined, `?org_id=${ORG}`)),
  },
  {
    name: "report an injury", roles: medical, seats: ["view_injuries", "manage_injuries"], writes: ["sports_injuries"],
    call: () => injuries.POST(request("POST", { orgId: ORG, memberId: "theirs", incidentDate: "2026-12-01", bodyArea: "knee", severity: "minor" })),
  },
  {
    name: "update an injury", roles: medical, seats: ["view_injuries", "manage_injuries"], writes: ["sports_injuries"],
    call: () => injuries.PATCH(request("PATCH", { id: "inj1", actionTaken: "Ice" })),
  },
  {
    name: "add equipment", roles: ["owner", "president", "captain", "equipment_manager"], seats: ["manage_equipment"], writes: ["sports_equipment"],
    call: () => equipment.POST(request("POST", { orgId: ORG, action: "add_item", itemName: "Ball", quantityTotal: 2 })),
  },
  {
    name: "add a tryout", roles: tryoutOfficers, seats: ["manage_tryouts"], writes: ["sports_tryouts"],
    call: () => tryouts.POST(request("POST", { orgId: ORG, candidateName: "Test Candidate" })),
  },
  {
    name: "change a tryout", roles: tryoutOfficers, seats: ["manage_tryouts"], writes: ["sports_tryouts"],
    call: () => tryouts.PATCH(request("PATCH", { id: "try1", orgId: ORG, status: "attended" })),
  },
  {
    name: "change a trip", roles: travelers, seats: ["manage_travel"], writes: ["sports_travel_trips"],
    call: () => trip.PATCH(request("PATCH", { orgId: ORG, status: "confirmed" }), params),
  },
  {
    name: "set trip costs", roles: travelers, seats: ["manage_travel"], writes: ["sports_trip_costs", "sports_travel_trips"],
    call: () => tripCosts.POST(request("POST", { orgId: ORG, playerCount: 10, subsidy: 0, lineItems: [{ category: "hotel", amount: 100 }] }), params),
  },
  {
    name: "put someone on a trip", roles: travelers, seats: ["manage_travel"], writes: ["sports_travel_roster"],
    call: () => tripRoster.POST(request("POST", { orgId: ORG, memberId: "theirs", action: "add" }), params),
  },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset, TEAM));

describe.each([
  ["change a trip", () => trip.PATCH(request("PATCH", { orgId: ORG, status: "confirmed" }), params)],
  ["read a trip", () => trip.GET(request("GET", undefined, `?org_id=${ORG}`), params)],
])("%s", (_name, call) => {
  it("is only for teams", async () => {
    signInAs(db, "president", "active", ORG, { type: "fraternity" });
    expect((await call()).status).toBe(403);
  });
});

it("a suspended player can't open a trip", async () => {
  signInAs(db, "player", "active", ORG, TEAM);
  expect((await trip.GET(request("GET", undefined, `?org_id=${ORG}`), params)).status).toBe(200);
  signInAs(db, "player", "suspended", ORG, TEAM);
  expect((await trip.GET(request("GET", undefined, `?org_id=${ORG}`), params)).status).toBe(403);
});

describe("waivers", () => {
  const sign = (memberId?: string) => waivers.POST(request("POST", { orgId: ORG, waiverType: "liability", memberId }));

  it.each([["without naming anyone", undefined], ["naming themselves", "mine"]])("any member signs their own, %s", async (_how, id) => {
    signInAs(db, "player");
    expect((await sign(id)).status).toBe(200);
    expect(writesTo(db, "sports_waivers")).toHaveLength(1);
    signInAs(reset(), "player", "suspended");
    expect((await sign(id)).status).toBe(403);
    expect(writesTo(db, "sports_waivers")).toEqual([]);
  });

  it("officers who record them today still can, along with everyone who has Manage waivers", async () => {
    const allowed: RoleName[] = [];
    for (const role of ALL_ROLES) {
      signInAs(reset(), role);
      if ((await sign("theirs")).status < 400) allowed.push(role);
      else expect(writesTo(db, "sports_waivers"), role).toEqual([]);
    }
    expect(allowed.sort()).toEqual([
      "owner", "president", "vice_president", "treasurer", "secretary", "risk_manager", "captain", "coach",
      "travel_coordinator", "safety_officer", "campus_rec_admin",
    ].sort());
  });
});

describe("recording someone else's waiver", () => {
  const record = () => waivers.POST(request("POST", { orgId: ORG, waiverType: "liability", memberId: "theirs" }));

  it("works through a Manage waivers seat", async () => {
    signInAs(db, "player");
    expect((await record()).status).toBe(403);
    db.seats = ["manage_waivers"];
    expect((await record()).status).toBe(200);
  });

  it("is refused when access can't be checked", async () => {
    signInAs(db, "safety_officer");
    db.failOn.add("rpc.has_permission");
    expect((await record()).status).toBe(503);
    expect(db.writes).toEqual([]);
  });
});

describe("when the database turns a seat holder's change down", () => {
  const inStock = () => db.tables.sports_equipment[0].quantity_available;
  beforeEach(() => {
    signInAs(db, "player", "active", ORG, TEAM);
    db.seats = ["manage_equipment", "manage_travel"];
  });

  it.each([
    ["returning one item", { action: "return", assignmentId: "as1" }],
    ["returning several items", { action: "return_bulk", assignmentIds: ["as1"] }],
  ])("%s says it is still signed out and leaves the count alone", async (_name, body) => {
    const send = () => equipment.POST(request("POST", { orgId: ORG, ...body }));
    // The person may see the item but not change it.
    db.failOn.add("sports_equipment_assignments.update");
    expect((await send()).status).toBeGreaterThanOrEqual(400);
    expect(inStock()).toBe(0);
    db.failOn.clear();
    expect((await send()).status).toBe(200);
    expect(inStock()).toBe(1);
  });

  it("taking someone off a trip says it didn't happen", async () => {
    const remove = () => tripRoster.POST(request("POST", { orgId: ORG, memberId: "theirs", action: "remove" }), params);
    db.hidden = ["sports_travel_roster"];
    expect((await remove()).status).toBe(404);
    db.hidden = [];
    expect((await remove()).status).toBe(200);
  });
});
