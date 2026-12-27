// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Permission } from "@/lib/permissions";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { ORG, request, signInAs } from "./02-route-access";

let db: FakeDb;
let mayDo: Permission[] = [];
let reports: object[] = [];
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user") }));
vi.mock("@/lib/attendance-points", () => ({ getPointsEligibilityMin: async () => 0 }));
vi.mock("@/hooks/use-org", () => ({ useOrg: () => ({ orgId: "o1" }) }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: (p: Permission) => mayDo.includes(p), loading: false }) }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: (table: string) => {
      const query = { select: () => query, eq: () => query, in: () => query, order: async () => ({ data: table === "sports_injuries" ? reports : [], error: null }) };
      return query;
    },
  }),
}));
import { GET as readTrip } from "@/app/api/sports/travel/[tripId]/route";
import { InjuriesClient } from "@/components/injuries/injuries-client";
import { assessMemberEligibility, eligibilityIssueLabel } from "@/lib/sports-eligibility";

beforeEach(() => { mayDo = []; reports = [{ id: "i1", severity: "severe", body_area: "knee", description: "Torn", incident_date: "2026-12-01", is_cleared: false, member_profiles: { full_name: "Pat" } }]; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("a team trip", () => {
  const person = (id: string, unavailable: boolean) => ({ id, org_id: ORG, user_id: id === "mine" ? "u1" : "u2", full_name: `Name ${id}`, membership_status: "active", payment_status: "overdue", attendance_rate: 40, is_unavailable: unavailable });
  beforeEach(() => {
    db = createFakeDb();
    db.tables = {
      sports_travel_trips: [{ id: "t1", org_id: ORG, title: "Regionals" }],
      member_profiles: [person("mine", false), person("theirs", true)],
      sports_travel_roster: ["mine", "theirs"].map((id) => ({ id: `r-${id}`, trip_id: "t1", member_id: id, confirmed: true, payment_status: "pending", member_profiles: person(id, id === "theirs") })),
      sports_trip_costs: [], sports_waivers: [], member_point_entries: [], payment_items: [],
    };
  });
  const read = async (role: string) => {
    signInAs(db, role, "active", ORG, { type: "club_sports" });
    const res = await readTrip(request("GET", undefined, `?org_id=${ORG}`), { params: Promise.resolve({ tripId: "t1" }) });
    return { status: res.status, body: await res.json() };
  };

  it("shows a teammate names only, and their own payment", async () => {
    const { body } = await read("player");
    expect(body.roster.map((r: { member_profiles: object; payment_status: string | null }) => [r.member_profiles, r.payment_status])).toEqual([
      [{ id: "mine", full_name: "Name mine" }, "pending"], [{ id: "theirs", full_name: "Name theirs" }, null],
    ]);
    expect(body.availableMembers).toEqual([]);
    expect(body.readiness.ineligiblePlayers).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/injur|unavailable|overdue|attendance_rate/i);
  });

  it("tells trip managers who is unavailable, never why", async () => {
    const { body } = await read("travel_coordinator");
    const blocked = body.readiness.ineligiblePlayers.find((p: { memberId: string }) => p.memberId === "theirs");
    expect(blocked.issues).toContain("unavailable");
    expect(JSON.stringify(body)).not.toMatch(/injur/i);
  });

  it("asks to try again when access can't be checked", async () => {
    db.failOn.add("rpc.has_permission");
    expect((await read("travel_coordinator")).status).toBe(503);
  });
});

it("the reason someone can't play reads \"Unavailable\"", () => {
  const { issues } = assessMemberEligibility({ membershipStatus: "active", paymentStatus: "current", attendanceRate: 100, isUnavailable: true, requiredWaiverTypes: [] });
  expect(issues.map(eligibilityIssueLabel)).toEqual(["Unavailable"]);
});

describe("the injuries page", () => {
  it("lets a player read their own report, and nothing to change", async () => {
    render(<InjuriesClient />);
    expect(await screen.findByText(/knee/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /File report|Mark cleared/ })).toBeNull();
    expect(screen.queryByText("Severe+")).toBeNull();
  });
  it("lets someone who only views reports read them all", async () => {
    mayDo = ["view_injuries"];
    render(<InjuriesClient />);
    expect(await screen.findByText("Severe+")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /File report|Mark cleared/ })).toBeNull();
  });
  it("lets the people who handle injuries file and clear them", async () => {
    mayDo = ["view_injuries", "manage_injuries"];
    render(<InjuriesClient />);
    expect(await screen.findByRole("button", { name: "Mark cleared" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "File report" })).toBeTruthy();
  });
});

it("nothing reads the old injury flag from the roster", () => {
  const found: string[] = [];
  const look = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) look(path);
      else if (/\.tsx?$/.test(name) && readFileSync(path, "utf8").includes("is_injured")) found.push(path);
    }
  };
  for (const folder of ["app", "components", "lib", "types", "hooks"]) look(join(process.cwd(), folder));
  expect(found).toEqual([]);
});
