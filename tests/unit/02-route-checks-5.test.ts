import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, OTHER_ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const client = fakeClient(db, "user");
    // The three lists migration 272 adds for reading elections have their own database tests.
    const lists = ["club_election_results", "my_club_votes", "club_election_states"];
    return { ...client, rpc: async (fn: string, args: Record<string, unknown>) => (lists.includes(fn) ? { data: [], error: null } : client.rpc(fn, args)) };
  },
  createServiceClient: async () => fakeClient(db, "service"),
}));

import * as elections from "@/app/api/club/elections/route";
import * as candidates from "@/app/api/club/elections/candidates/route";
import * as applications from "@/app/api/club/membership/route";
import * as serviceGoals from "@/app/api/club/service-goals/route";
import * as ideas from "@/app/api/interchapter/ideas/route";
import * as proposals from "@/app/api/interchapter/proposals/route";

const CLUB = { type: "general_org" };

function reset(): FakeDb {
  db = createFakeDb();
  db.tables = {
    club_elections: [{ id: "el1", org_id: ORG, title: "Spring", status: "draft" }],
    club_membership_applications: [{ id: "app1", org_id: ORG, full_name: "Test Applicant" }],
    interchapter_proposals: [
      { id: "p1", proposing_org_id: OTHER_ORG, target_org_id: ORG, status: "pending" },
      { id: "p2", proposing_org_id: "someone-else", target_org_id: "another", status: "pending" },
    ],
    profiles: [{ id: "u1", full_name: "Test Officer" }],
    // Shared events are switched on, so these checks are about who may act.
    organizations: [ORG, OTHER_ORG].map((id) => ({ id, settings: { platform_modules: { interchapter: true } } })),
  };
  return db;
}
beforeEach(() => { reset(); });

const rosterEditors: RoleName[] = ["owner", "president", "vice_president", "secretary", "captain", "co_captain", "coach"];
const settingsOfficers: RoleName[] = ["owner", "president", "vice_president", "advisor"];
const eventOfficers: RoleName[] = [
  ...rosterEditors, "social_chair", "recruitment_chair", "risk_manager", "philanthropy_chair", "nme_chair", "pr_chair",
];

const clubRoutes: RouteAccess[] = [
  {
    name: "add a membership application", roles: rosterEditors, seats: ["edit_roster"], writes: ["club_membership_applications"],
    call: () => applications.POST(request("POST", { orgId: ORG, fullName: "Test Applicant" })),
  },
  {
    name: "decide a membership application", roles: rosterEditors, seats: ["edit_roster"], writes: ["club_membership_applications"],
    call: () => applications.PATCH(request("PATCH", { id: "app1", orgId: ORG, status: "accepted" })),
  },
  {
    name: "set the service goal", roles: rosterEditors, seats: ["edit_roster"], writes: ["club_service_goals"],
    call: () => serviceGoals.PUT(request("PUT", { orgId: ORG, semesterLabel: "Spring", targetHours: 100 })),
  },
  {
    name: "start an election", roles: settingsOfficers, seats: ["manage_org_settings"], writes: ["club_elections"],
    call: () => elections.POST(request("POST", { orgId: ORG, title: "Spring", position: "President" })),
  },
  {
    name: "open or close an election", roles: settingsOfficers, seats: ["manage_org_settings"], writes: ["club_elections"],
    call: () => elections.PATCH(request("PATCH", { orgId: ORG, id: "el1", status: "open" })),
  },
  {
    name: "add a candidate", roles: rosterEditors, seats: ["edit_roster"], writes: ["club_election_candidates"],
    call: () => candidates.POST(request("POST", { orgId: ORG, electionId: "el1", displayName: "Test Candidate" })),
  },
];
describe.each(clubRoutes)("$name", (route) => {
  checkRouteAccess(route, reset, CLUB);

  it("is only for clubs", async () => {
    signInAs(db, "president", "active", ORG, { type: "fraternity" });
    expect((await route.call()).status).toBe(403);
    expect(db.writes).toEqual([]);
  });
});

describe("a candidate belongs to the election's club", () => {
  beforeEach(() => {
    db.tables.club_elections.push({ id: "el2", org_id: OTHER_ORG, title: "Theirs", status: "draft" });
    db.tables.member_profiles = [{ id: "ours", org_id: ORG }, { id: "theirs", org_id: OTHER_ORG }];
    signInAs(db, "president", "active", ORG, CLUB);
    // An officer of both clubs, so only the match itself can refuse.
    db.tables.org_members.push({ id: "m2", org_id: OTHER_ORG, user_id: db.userId, role: "president", status: "active", organizations: CLUB });
  });
  const add = (fields: object) => candidates.POST(request("POST", { orgId: ORG, electionId: "el1", displayName: "Someone", ...fields }));

  it("adds a member of the club, or someone who isn't on the roster", async () => {
    expect((await add({ memberId: "ours" })).status).toBe(200);
    expect((await add({})).status).toBe(200);
    expect(db.tables.club_election_candidates).toHaveLength(2);
  });

  it.each([
    ["another club's election", { electionId: "el2" }],
    ["another club's election and member", { electionId: "el2", memberId: "theirs" }],
    ["another club's member", { memberId: "theirs" }],
    ["an election that isn't there", { electionId: "gone" }],
  ])("refuses %s", async (_what, fields) => {
    expect((await add(fields)).status).toBe(404);
    expect(db.writes).toEqual([]);
  });

  it("saves nothing when it can't check", async () => {
    db.failOn.add("club_elections.select");
    expect((await add({})).status).toBe(500);
    expect(db.writes).toEqual([]);
  });
});

const memberReads: RouteAccess[] = [
  { name: "read elections", roles: ALL_ROLES, seats: [], anyMember: true, call: () => elections.GET(request("GET", undefined, `?org_id=${ORG}`)) },
  { name: "read the service goal", roles: ALL_ROLES, seats: [], anyMember: true, call: () => serviceGoals.GET(request("GET", undefined, `?org_id=${ORG}`)) },
  { name: "open the applications list", roles: ALL_ROLES, seats: [], anyMember: true, call: () => applications.GET(request("GET", undefined, `?org_id=${ORG}`)) },
];
describe.each(memberReads)("$name", (route) => checkRouteAccess(route, reset, CLUB));

const sharedRoutes: RouteAccess[] = [
  {
    name: "share an event idea", roles: eventOfficers, seats: ["manage_events"], writes: ["interchapter_ideas"],
    call: () => ideas.POST(request("POST", { orgId: ORG, title: "Mixer" })),
  },
  {
    name: "send a proposal", roles: eventOfficers, seats: ["manage_events"], writes: ["interchapter_proposals"],
    call: () => proposals.POST(request("POST", { orgId: ORG, targetOrgId: OTHER_ORG, eventName: "Mixer" })),
  },
  {
    name: "answer a proposal", roles: eventOfficers, seats: ["manage_events"], writes: ["interchapter_proposals"],
    call: () => proposals.PATCH(request("PATCH", { id: "p1", orgId: ORG, status: "accepted" })),
  },
];
describe.each(sharedRoutes)("$name", (route) => checkRouteAccess(route, reset));

it("an officer can't change a proposal between two other chapters", async () => {
  signInAs(db, "president");
  expect((await proposals.PATCH(request("PATCH", { id: "p2", orgId: ORG, status: "accepted" }))).status).toBe(403);
  expect(db.writes).toEqual([]);
});
