import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, OTHER_ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));

import * as equipment from "@/app/api/equipment/route";
import * as injuries from "@/app/api/injuries/route";
import * as tryouts from "@/app/api/sports/tryouts/route";
import * as waivers from "@/app/api/waivers/route";

const TEAM = { type: "club_sports" };
/** Something signed out, and something the other team has signed out. */
const OUT = "44444444-4444-4444-8444-444444444441";
const THEIRS = "44444444-4444-4444-8444-444444444442";

function reset(): FakeDb {
  db = createFakeDb();
  db.tables = {
    member_profiles: [
      { id: "mine", org_id: ORG, user_id: "u1", full_name: "Me" },
      { id: "theirs", org_id: ORG, user_id: "u2", full_name: "Test Player" },
    ],
    sports_equipment: [{ id: "eq1", org_id: ORG, quantity_available: 0 }],
    sports_equipment_assignments: [{ id: OUT, equipment_id: "eq1", member_id: "theirs", returned_at: null }],
    sports_injuries: [{ id: "inj1", org_id: ORG, member_id: "theirs", is_cleared: false }],
    sports_tryouts: [{ id: "try1", org_id: ORG, candidate_name: "Test Candidate" }],
    sports_waivers: [{ id: "w1", org_id: ORG, member_id: "theirs", waiver_type: "liability" }],
  };
  return db;
}
beforeEach(() => { reset(); });

const rosterEditors: RoleName[] = ["owner", "president", "vice_president", "secretary", "captain", "co_captain", "coach"];
/** The roles the database has always let write a report. */
const medical: RoleName[] = ["owner", "president", "captain", "coach", "safety_officer"];
const membersOnly: RoleName[] = ["general_member", "alumni", "parent", "player"];
/** Changed by this task: tryout coordinators run tryouts, as decided on the release plan. */
const tryoutOfficers: RoleName[] = [...rosterEditors, "tryout_coordinator"];

const routes: RouteAccess[] = [
  {
    name: "read everyone's waivers", roles: ALL_ROLES.filter((r) => !membersOnly.includes(r)), seats: ["view_reports", "edit_roster"],
    call: () => waivers.GET(request("GET", undefined, `?org_id=${ORG}`)),
  },
  {
    name: "report an injury", roles: medical, seats: ["manage_injuries"], writes: ["sports_injuries"],
    call: () => injuries.POST(request("POST", { orgId: ORG, memberId: "theirs", incidentDate: "2026-12-01", bodyArea: "knee", severity: "minor" })),
  },
  {
    name: "update an injury", roles: medical, seats: ["manage_injuries"], writes: ["sports_injuries"],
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
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset, TEAM));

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

describe("returning equipment", () => {
  const inStock = (n = 0) => db.tables.sports_equipment[n].quantity_available;
  beforeEach(() => {
    signInAs(db, "player", "active", ORG, TEAM);
    db.seats = ["manage_equipment"];
    db.tables.sports_equipment.push({ id: "eq2", org_id: OTHER_ORG, quantity_available: 0 });
    db.tables.sports_equipment_assignments.push({ id: THEIRS, equipment_id: "eq2", member_id: "x", returned_at: null });
  });
  const ways: Array<[string, (id: string) => object]> = [
    ["one item", (id) => ({ action: "return", assignmentId: id })],
    ["several items", (id) => ({ action: "return_bulk", assignmentIds: [id, id] })],
  ];
  describe.each(ways)("%s", (_name, body) => {
    const send = (id = OUT) => equipment.POST(request("POST", { orgId: ORG, ...body(id) }));

    it("counts once, however often it is sent", async () => {
      expect((await send()).status).toBe(200);
      expect(inStock()).toBe(1);
      expect((await send()).status).toBe(200);
      expect(inStock()).toBe(1);
    });

    it("says it is still signed out when the stock can't be saved, and changes nothing", async () => {
      db.failOn.add("rpc.return_team_equipment");
      const res = await send();
      expect(res.status).toBe(500);
      expect((await res.json()).error).toBe("We couldn't mark that as returned. It is still signed out.");
      expect(inStock()).toBe(0);
      expect(db.writes).toEqual([]);
    });

    it("finds only the chosen team's items", async () => {
      expect((await send(THEIRS)).status).toBe(404);
      expect(inStock(1)).toBe(0);
    });

    it("needs a real item, and permission", async () => {
      expect((await send("not-an-id")).status).toBe(400);
      db.seats = [];
      expect((await send()).status).toBe(403);
      expect(db.writes).toEqual([]);
    });
  });
});
