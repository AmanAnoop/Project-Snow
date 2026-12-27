import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
const decide = vi.hoisted(() => vi.fn(async () => ({ data: { outcome: "decided", request: { id: "r" }, entry: null }, error: null })));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const client = fakeClient(db, "user");
    return { ...client, rpc: async (fn: string, args: Record<string, unknown>) => (fn === "decide_point_request" ? decide() : client.rpc(fn, args)) };
  },
  createServiceClient: async () => fakeClient(db, "service"),
}));
vi.mock("@/lib/notifications", () => ({ createNotification: async () => ({ error: null }) }));
vi.mock("@/lib/org-time-zone", () => ({ loadOrgTimeZone: async () => "America/New_York" }));
// The fake client has no paging; fetchAllRows has its own tests.
vi.mock("@/lib/supabase/paging", () => ({ fetchAllRows: async (build: () => PromiseLike<{ data: unknown[] | null; error: unknown }>) => build() }));

import * as points from "@/app/api/member-points/route";
import * as pointsFile from "@/app/api/member-points/export/route";
import * as opportunities from "@/app/api/point-opportunities/route";
import * as requests from "@/app/api/point-requests/route";
import * as decision from "@/app/api/point-requests/[id]/route";
import * as goals from "@/app/api/study-hours/overrides/route";
import * as progress from "@/app/api/study-hours/progress/route";
import * as goal from "@/app/api/study-hours/settings/route";

const MEMBER = "22222222-2222-4222-8222-222222222222";
function reset(): FakeDb {
  decide.mockClear();
  db = createFakeDb();
  db.tables = {
    organizations: [{ id: ORG, settings: {} }],
    member_profiles: [
      { id: "mine", org_id: ORG, user_id: "u1", full_name: "Me", membership_status: "active" },
      { id: MEMBER, org_id: ORG, user_id: "u2", full_name: "Test Member", membership_status: "active" },
    ],
    member_point_entries: [{ id: "e1", org_id: ORG, member_id: "mine", points: 1 }, { id: "e2", org_id: ORG, member_id: MEMBER, points: 2 }],
    point_requests: [{ id: "r1", org_id: ORG, member_id: "mine", status: "pending" }, { id: "r2", org_id: ORG, member_id: MEMBER, status: "pending" }],
    point_opportunities: [{ id: "o1", org_id: ORG, name: "Set up", points: 2, active: true }],
    study_hours_goal_overrides: [{ id: "g1", org_id: ORG, member_id: MEMBER, weekly_goal: 5 }],
  };
  return db;
}
beforeEach(() => { reset(); });

/** The roles these routes let in before, when they went by the role alone. */
const pointsRoles: RoleName[] = [
  "owner", "president", "vice_president", "secretary", "social_chair", "recruitment_chair", "risk_manager",
  "philanthropy_chair", "nme_chair", "pr_chair", "captain", "co_captain", "coach",
];
const studyRoles: RoleName[] = ["owner", "president", "vice_president", "secretary", "captain", "co_captain", "coach"];
const pointsSeats: RouteAccess["seats"] = ["manage_points"];
const studySeats: RouteAccess["seats"] = ["manage_study_hours"];

const routes: RouteAccess[] = [
  { name: "award points", roles: pointsRoles, seats: pointsSeats, writes: ["member_point_entries"], call: () => points.POST(request("POST", { orgId: ORG, memberId: MEMBER, points: 5 })) },
  { name: "download the standings", roles: pointsRoles, seats: pointsSeats, call: () => pointsFile.GET(request("GET", undefined, `?org_id=${ORG}`)) },
  { name: "add an opportunity", roles: pointsRoles, seats: pointsSeats, writes: ["point_opportunities"], call: () => opportunities.POST(request("POST", { orgId: ORG, name: "Clean up", points: 2 })) },
  { name: "change an opportunity", roles: pointsRoles, seats: pointsSeats, writes: ["point_opportunities"], call: () => opportunities.PATCH(request("PATCH", { orgId: ORG, id: "o1", active: false })) },
  { name: "decide a point request", roles: pointsRoles, seats: pointsSeats, call: () => decision.PATCH(request("PATCH", { orgId: ORG, action: "approve" }), { params: Promise.resolve({ id: "r2" }) }) },
  { name: "set the chapter's study goal", roles: studyRoles, seats: studySeats, writes: ["organizations"], call: () => goal.PATCH(request("PATCH", { orgId: ORG, weeklyGoal: 6 })) },
  { name: "set one member's study goal", roles: studyRoles, seats: studySeats, writes: ["study_hours_goal_overrides"], call: () => goals.POST(request("POST", { orgId: ORG, memberId: MEMBER, weeklyGoal: 6 })) },
  { name: "remove one member's study goal", roles: studyRoles, seats: studySeats, writes: ["study_hours_goal_overrides"], call: () => goals.DELETE(request("DELETE", undefined, `?org_id=${ORG}&member_id=${MEMBER}`)) },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

const everyone: RouteAccess[] = [
  { name: "read the opportunities", roles: ALL_ROLES, seats: [], anyMember: true, call: () => opportunities.GET(request("GET", undefined, `?org_id=${ORG}`)) },
  { name: "ask for points", roles: ALL_ROLES, seats: [], anyMember: true, writes: ["point_requests"], call: () => requests.POST(request("POST", { orgId: ORG, reason: "Set up chairs", pointsRequested: 2 })) },
  { name: "read points", roles: ALL_ROLES, seats: [], anyMember: true, call: () => points.GET(request("GET", undefined, `?org_id=${ORG}`)) },
  { name: "read point requests", roles: ALL_ROLES, seats: [], anyMember: true, call: () => requests.GET(request("GET", undefined, `?org_id=${ORG}`)) },
  { name: "read study progress", roles: ALL_ROLES, seats: [], anyMember: true, call: () => progress.GET(request("GET", undefined, `?org_id=${ORG}`)) },
];
describe.each(everyone)("$name", (route) => checkRouteAccess(route, reset));

describe("lists that show managers everyone and members their own", () => {
  const lists: Array<[string, RoleName[], "manage_points" | "manage_study_hours", () => Promise<number>]> = [
    ["points", pointsRoles, "manage_points", async () => (await (await points.GET(request("GET", undefined, `?org_id=${ORG}`))).json()).entries.length],
    ["point requests", pointsRoles, "manage_points", async () => (await (await requests.GET(request("GET", undefined, `?org_id=${ORG}`))).json()).length],
    ["study progress", studyRoles, "manage_study_hours", async () => (await (await progress.GET(request("GET", undefined, `?org_id=${ORG}`))).json()).rows.length],
  ];

  it.each(lists)("%s", async (_name, managers, seat, count) => {
    const seesAll: RoleName[] = [];
    for (const role of ALL_ROLES) {
      signInAs(reset(), role);
      const n = await count();
      if (n === 2) seesAll.push(role);
      else expect(n, role).toBe(1);
    }
    expect(seesAll.sort()).toEqual([...managers].sort());
    signInAs(reset(), "general_member");
    db.seats = [seat];
    expect(await count()).toBe(2);
  });

  it("ask to try again when access can't be checked, rather than show part of the list", async () => {
    signInAs(db, "president");
    db.failOn.add("rpc.has_permission");
    for (const call of [points.GET, requests.GET, progress.GET]) expect((await call(request("GET", undefined, `?org_id=${ORG}`))).status).toBe(503);
  });
});

it("a standings file that couldn't be read in full isn't sent", async () => {
  signInAs(db, "president");
  db.failOn.add("member_point_entries.select");
  expect((await pointsFile.GET(request("GET", undefined, `?org_id=${ORG}`))).status).toBe(500);
});
