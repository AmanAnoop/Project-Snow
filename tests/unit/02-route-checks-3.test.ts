import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleName } from "@/lib/permissions";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";
import { ALL_ROLES, checkRouteAccess, ORG, request, signInAs, type RouteAccess } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));
const points = vi.hoisted(() => ({ award: vi.fn(async () => ({ awarded: true, points: 1 })), minimum: vi.fn(async () => ({})) }));
vi.mock("@/lib/attendance-points", async (original) => ({
  ...(await original<typeof import("@/lib/attendance-points")>()),
  awardCheckInPoints: points.award,
  saveEligibilityMin: points.minimum,
}));

import * as alumni from "@/app/api/alumni/route";
import * as alumniImport from "@/app/api/alumni/import/route";
import * as pointRules from "@/app/api/attendance-point-rules/route";
import * as awardPoints from "@/app/api/attendance-points/award/route";
import * as campaigns from "@/app/api/philanthropy/route";
import * as studyHours from "@/app/api/study-hours/route";

function reset(): FakeDb {
  db = createFakeDb();
  db.tables = {
    alumni_profiles: [{ id: "al1", org_id: ORG, full_name: "Test Alum" }],
    attendance_point_rules: [],
    member_profiles: [
      { id: "mine", org_id: ORG, user_id: "u1", full_name: "Me" },
      { id: "theirs", org_id: ORG, user_id: "u2", full_name: "Test Member" },
    ],
    organizations: [{ id: ORG, settings: {} }],
    study_hours: [
      { id: "sh1", org_id: ORG, member_id: "theirs", member_profiles: { user_id: "u2" } },
      { id: "sh2", org_id: ORG, member_id: "mine", member_profiles: { user_id: "u1" } },
    ],
  };
  points.award.mockClear();
  points.minimum.mockClear();
  return db;
}
beforeEach(() => { reset(); });

const rosterEditors: RoleName[] = ["owner", "president", "vice_president", "secretary", "captain", "co_captain", "coach"];
const eventOfficers: RoleName[] = [
  ...rosterEditors, "social_chair", "recruitment_chair", "risk_manager", "philanthropy_chair", "nme_chair", "pr_chair",
];
const alumniOfficers: RoleName[] = [...rosterEditors, "philanthropy_chair", "alumni_chair"];
const session = (memberId: string) => ({ orgId: ORG, memberId, sessionDate: "2026-12-01", hours: 2 });

const routes: RouteAccess[] = [
  {
    name: "start a fundraiser", roles: [...eventOfficers, "treasurer"], seats: ["manage_events", "manage_payments"],
    writes: ["philanthropy_campaigns", "audit_logs"],
    call: () => campaigns.POST(request("POST", { orgId: ORG, title: "Pancake day" })),
  },
  {
    name: "change point rules", roles: [...eventOfficers, "advisor"], seats: ["manage_events", "edit_roster", "manage_org_settings"],
    call: () => pointRules.PUT(request("PUT", { orgId: ORG })),
  },
  {
    name: "award check-in points", roles: eventOfficers, seats: ["manage_events"],
    call: () => awardPoints.POST(request("POST", { orgId: ORG, memberId: "theirs", eventId: "e1", eventType: "chapter" })),
  },
  {
    name: "read the alumni list", roles: ALL_ROLES.filter((r) => r !== "parent"), seats: ["view_reports", "manage_alumni", "view_roster"],
    call: () => alumni.GET(request("GET", undefined, `?org_id=${ORG}`)),
  },
  {
    name: "add an alum", roles: alumniOfficers, seats: ["manage_alumni", "edit_roster"], writes: ["alumni_profiles"],
    call: () => alumni.POST(request("POST", { orgId: ORG, fullName: "Test Alum" })),
  },
  {
    name: "import alumni", roles: alumniOfficers, seats: ["manage_alumni", "edit_roster"], writes: ["alumni_profiles", "audit_logs"],
    call: () => alumniImport.POST(request("POST", { orgId: ORG, rows: [{ name: "Test Alum" }] })),
  },
  {
    name: "log study hours for someone else", roles: rosterEditors, seats: ["edit_roster"], writes: ["study_hours"],
    call: () => studyHours.POST(request("POST", session("theirs"))),
  },
  {
    name: "confirm someone's study hours", roles: rosterEditors, seats: ["edit_roster"], writes: ["study_hours"],
    call: () => studyHours.PATCH(request("PATCH", { id: "sh1", orgId: ORG, verify: true })),
  },
];
describe.each(routes)("$name", (route) => checkRouteAccess(route, reset));

describe("log your own study hours", () => {
  checkRouteAccess({
    name: "", roles: ALL_ROLES, seats: [], anyMember: true, writes: ["study_hours"],
    call: () => studyHours.POST(request("POST", session("mine"))),
  }, reset);

  const saved = () => writesTo(db, "study_hours").map((w) => (w.values as { verified_by: unknown }).verified_by);

  it("waits for another officer to confirm it, even when an officer logs it", async () => {
    signInAs(db, "president");
    await studyHours.POST(request("POST", session("mine")));
    expect(saved()).toEqual([null]);
    expect((await studyHours.PATCH(request("PATCH", { id: "sh2", orgId: ORG, verify: true }))).status).toBe(403);
  });

  it("counts an officer's entry for someone else as confirmed, but not when access can't be checked", async () => {
    signInAs(db, "president");
    await studyHours.POST(request("POST", session("theirs")));
    expect(saved()).toEqual(["u1"]);
    signInAs(reset(), "president");
    db.failOn.add("rpc.has_permission");
    expect((await studyHours.POST(request("POST", session("theirs")))).status).toBe(503);
    expect(saved()).toEqual([]);
  });
});

describe("reading point rules", () => {
  it("says who can change them", async () => {
    const canManage = async () => (await (await pointRules.GET(request("GET", undefined, `?org_id=${ORG}`))).json()).canManage;
    signInAs(db, "general_member");
    expect(await canManage()).toBe(false);
    db.seats = ["manage_events"];
    expect(await canManage()).toBe(true);
    signInAs(db, "president", "suspended");
    expect(await canManage()).toBe(false);
  });
});

describe("saving point rules and the minimum together", () => {
  const rules = [{ event_type: "chapter", points: 2, label: "Chapter" }];
  const save = (body: object) => pointRules.PUT(request("PUT", { orgId: ORG, eligibilityMin: 50, ...body }));

  it("saves both", async () => {
    signInAs(db, "president");
    expect((await save({ rules })).status).toBe(200);
    expect(writesTo(db, "attendance_point_rules")).toHaveLength(1);
    expect(points.minimum).toHaveBeenCalledTimes(1);
  });

  it("changes neither when the rules are turned down", async () => {
    signInAs(db, "general_member");
    db.seats = ["manage_events"];
    db.failOn.add("attendance_point_rules.upsert");
    expect((await save({ rules })).status).toBe(400);
    db.tables.attendance_point_rules = [{ id: "r1", org_id: ORG, event_type: "chapter", points: 1 }];
    db.hidden = ["attendance_point_rules"];
    expect((await save({ rules: [] })).status).toBe(403);
    expect(points.minimum).not.toHaveBeenCalled();
  });

  it("saves the minimum by itself", async () => {
    signInAs(db, "president");
    expect((await save({})).status).toBe(200);
    expect(points.minimum).toHaveBeenCalledTimes(1);
  });
});
