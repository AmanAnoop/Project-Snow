import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));
vi.mock("@/lib/interest-extractor", () => ({
  extractInterestsFromBio: async () => ({ interests: ["hiking"], traits: [], summary: "Likes hiking" }),
}));

import * as bigLittle from "@/app/api/big-little/matches/route";
import * as modules from "@/app/api/nme/modules/route";
import * as progressReport from "@/app/api/nme/progress-report/route";
import * as seedModules from "@/app/api/nme/seed-modules/route";
import * as analytics from "@/app/api/pnm/analytics/route";
import * as enrich from "@/app/api/pnm/enrich-profile/route";
import * as evaluations from "@/app/api/pnm/evaluations/route";
import * as matches from "@/app/api/pnm/matches/route";
import * as bulkMatches from "@/app/api/pnm/matches/bulk/route";
import * as relationships from "@/app/api/pnm/relationships/route";

function reset(): FakeDb {
  db = createFakeDb();
  db.tables = {
    big_little_matches: [{ id: "bl1", org_id: ORG, big_id: "mp1", little_id: "mp2", status: "confirmed" }],
    member_profiles: [{ id: "mp1", org_id: ORG, user_id: "u2", full_name: "Test Member", membership_status: "active", interests: ["hiking"] }],
    nme_modules: [{ id: "mod1", org_id: ORG, title: "Values", is_required: true }],
    pnm_evaluations: [{ id: "ev1", pnm_id: "pnm1", comments: "Private" }],
    pnm_leads: [{ id: "pnm1", org_id: ORG, full_name: "Test Recruit", interests: ["hiking"], tags: [], status: "new" }],
    pnm_relationships: [{ id: "rel1", pnm_id: "pnm1", member_id: "mp1" }],
    pnm_rush_matches: [{ id: "rm1", org_id: ORG, pnm_id: "pnm1", member_id: "mp1", score: 50 }],
    profiles: [{ id: "u1", full_name: "Test Officer" }],
  };
  return db;
}
beforeEach(() => { reset(); });

const rosterEditors: RoleName[] = ["owner", "president", "vice_president", "secretary", "captain", "co_captain", "coach"];
const recruiters: RoleName[] = ["owner", "president", "recruitment_chair"];
const membersOnly: RoleName[] = ["general_member", "alumni", "parent", "player"];
const recruitSeats = ["view_recruitment", "manage_recruitment"] as const;

const routes: RouteAccess[] = [
  {
    name: "add a new member module", roles: [...rosterEditors, "nme_chair"], seats: ["manage_nme", "edit_roster"], writes: ["nme_modules"],
    call: () => modules.POST(request("POST", { orgId: ORG, title: "History" })),
  },
  {
    name: "change a new member module", roles: [...rosterEditors, "nme_chair"], seats: ["manage_nme", "edit_roster"], writes: ["nme_modules"],
    call: () => modules.PATCH(request("PATCH", { orgId: ORG, id: "mod1", title: "History" })),
  },
  {
    name: "delete a new member module", roles: [...rosterEditors, "nme_chair"], seats: ["manage_nme", "edit_roster"], writes: ["nme_modules"],
    call: () => modules.DELETE(request("DELETE", undefined, `?org_id=${ORG}&id=mod1`)),
  },
  {
    name: "add the starter modules", roles: ["owner", "president", "vice_president", "nme_chair", "advisor"],
    seats: ["manage_nme", "manage_org_settings"], writes: ["nme_modules"],
    // Only a chapter without modules gets them.
    call: () => { db.tables.nme_modules = []; return seedModules.POST(request("POST", { orgId: ORG })); },
  },
  {
    name: "read the new member progress report", roles: ALL_ROLES.filter((r) => !membersOnly.includes(r)), seats: ["view_reports", "manage_nme"],
    call: () => progressReport.GET(request("GET", undefined, `?org_id=${ORG}`)),
  },
  {
    name: "match a big and little", roles: [...rosterEditors, "recruitment_chair"], seats: ["edit_roster", "manage_recruitment"],
    writes: ["big_little_matches"],
    call: () => bigLittle.POST(request("POST", { orgId: ORG, bigId: "mp1", littleId: "mp2" })),
  },
  {
    name: "change a big and little match", roles: [...rosterEditors, "recruitment_chair"], seats: ["edit_roster", "manage_recruitment"],
    writes: ["big_little_matches"],
    call: () => bigLittle.PATCH(request("PATCH", { orgId: ORG, id: "bl1", status: "revealed" })),
  },
  {
    name: "read who knows a recruit", roles: recruiters, seats: recruitSeats,
    call: () => relationships.GET(request("GET", undefined, `?org_id=${ORG}&pnm_id=pnm1`)),
  },
  {
    name: "record who knows a recruit", roles: recruiters, seats: ["manage_recruitment"], writes: ["pnm_relationships"],
    call: () => relationships.POST(request("POST", { pnmId: "pnm1", memberId: "mp1", relationshipType: "friend" })),
  },
  {
    name: "read a recruit's matches", roles: recruiters, seats: recruitSeats,
    call: () => matches.GET(request("GET", undefined, `?org_id=${ORG}&pnm_id=pnm1`)),
  },
  {
    name: "work out a recruit's matches again", roles: recruiters, seats: recruitSeats, writes: ["pnm_rush_matches"],
    call: () => matches.GET(request("GET", undefined, `?org_id=${ORG}&pnm_id=pnm1&refresh=true`)),
  },
  {
    name: "work out every recruit's matches", roles: recruiters, seats: ["manage_recruitment"], writes: ["pnm_rush_matches"],
    call: () => bulkMatches.POST(request("POST", { orgId: ORG })),
  },
  {
    name: "add interests to a recruit", roles: recruiters, seats: ["manage_recruitment"], writes: ["pnm_leads", "pnm_enrichment_logs"],
    call: () => enrich.POST(request("POST", { orgId: ORG, pnmId: "pnm1", bioText: "I like hiking", consentConfirmed: true })),
  },
  {
    name: "read recruitment numbers", roles: recruiters, seats: recruitSeats,
    call: () => analytics.GET(request("GET", undefined, `?org_id=${ORG}`)),
  },
  {
    name: "read recruit evaluations", roles: recruiters, seats: recruitSeats,
    call: () => evaluations.GET(request("GET", undefined, `?org_id=${ORG}`)),
  },
  {
    name: "evaluate a recruit", roles: recruiters, seats: recruitSeats, writes: ["pnm_evaluations"],
    call: () => evaluations.POST(request("POST", { orgId: ORG, pnmId: "pnm1", scores: {} })),
  },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

describe("read the new member modules", () => {
  checkRouteAccess({
    name: "", roles: ALL_ROLES, seats: [], anyMember: true,
    call: () => modules.GET(request("GET", undefined, `?org_id=${ORG}`)),
  }, reset);
});

describe("when the database hides the rows from a seat holder", () => {
  beforeEach(() => {
    signInAs(db, "general_member");
    db.seats = ["manage_recruitment", "manage_nme"];
    db.hidden = ["pnm_leads", "pnm_relationships", "nme_modules"];
  });

  it.each([
    ["recruitment numbers", () => analytics.GET(request("GET", undefined, `?org_id=${ORG}`)), 403],
    ["evaluations", () => evaluations.GET(request("GET", undefined, `?org_id=${ORG}`)), 403],
    ["who knows a recruit", () => relationships.GET(request("GET", undefined, `?org_id=${ORG}&pnm_id=pnm1`)), 403],
    ["working out every match", () => bulkMatches.POST(request("POST", { orgId: ORG })), 403],
    ["removing a connection", () => relationships.DELETE(request("DELETE", undefined, "?id=rel1")), 404],
    ["deleting a module", () => modules.DELETE(request("DELETE", undefined, `?org_id=${ORG}&id=mod1`)), 404],
  ])("%s says no instead of showing nothing or success", async (_name, call, status) => {
    expect((await call()).status).toBe(status);
  });

  it.each([
    ["one recruit's matches", () => matches.GET(request("GET", undefined, `?org_id=${ORG}&pnm_id=pnm1&refresh=true`))],
    ["every recruit's matches", () => bulkMatches.POST(request("POST", { orgId: ORG }))],
  ])("doesn't say %s were updated when saving them was refused", async (_name, call) => {
    db.hidden = [];
    db.failOn.add("pnm_rush_matches.insert");
    expect((await call()).status).toBe(500);
  });

  it("shows all of the evaluations or none, never only some", async () => {
    db.hidden = ["pnm_evaluations"];
    expect((await evaluations.GET(request("GET", undefined, `?org_id=${ORG}`))).status).toBe(403);
    db.hidden = [];
    expect((await evaluations.GET(request("GET", undefined, `?org_id=${ORG}`))).status).toBe(200);
  });

  it("still shows a chapter with no recruits yet as empty", async () => {
    db.tables.pnm_leads = [];
    expect((await analytics.GET(request("GET", undefined, `?org_id=${ORG}`))).status).toBe(200);
  });
});
