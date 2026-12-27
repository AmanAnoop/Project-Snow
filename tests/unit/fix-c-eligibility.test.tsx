// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, fakeClient, type FakeDb } from "./02-fake-db";
import { checkRouteAccess, ORG, request, signInAs } from "./02-route-access";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient(db, "user") }));
vi.mock("@/lib/attendance-points", () => ({ getPointsEligibilityMin: async () => 0 }));

import { GET } from "@/app/api/sports/eligibility/route";
import { GET as readTrip } from "@/app/api/sports/travel/[tripId]/route";
import { SportsEligibilitySummary } from "@/components/roster/sports-eligibility-summary";

const player = (id: string, over: object = {}) => ({ id, org_id: ORG, user_id: `user-${id}`, full_name: `Name ${id}`, membership_status: "active", payment_status: "current", attendance_rate: 100, is_unavailable: false, ...over });
const waivers = (id: string) => ["liability", "emergency_contact", "travel_authorization"].map((waiver_type) => ({ id: `${id}-${waiver_type}`, org_id: ORG, member_id: id, waiver_type, status: "completed" }));

function seed() {
  db = createFakeDb();
  db.tables = {
    member_profiles: [player("ready"), player("owes", { payment_status: "overdue", membership_status: "new_member" }), player("gone", { membership_status: "alumni" })],
    sports_waivers: [...waivers("ready"), ...waivers("owes")],
    member_point_entries: [], sports_travel_trips: [{ id: "t1", org_id: ORG }], sports_travel_roster: [], sports_trip_costs: [], payment_items: [],
  };
  return db;
}
const ask = () => GET(request("GET", undefined, `?org_id=${ORG}`));

beforeEach(() => { seed(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("who may read eligibility", () => {
  checkRouteAccess({
    name: "eligibility",
    roles: ["owner", "president", "vice_president", "treasurer", "secretary", "captain", "co_captain", "coach", "travel_coordinator"],
    seats: ["edit_roster", "manage_travel", "manage_payments"],
    call: ask,
  }, seed);
});

it("gives each current player a yes or no, and why", async () => {
  signInAs(db, "coach", "active", ORG, { type: "club_sports" });
  expect((await (await ask()).json()).players).toEqual([
    { id: "ready", name: "Name ready", eligible: true, issues: [] },
    { id: "owes", name: "Name owes", eligible: false, issues: ["dues_overdue"] },
  ]);
});

it("gives the trip screen the same answer", async () => {
  signInAs(db, "captain", "active", ORG, { type: "club_sports" });
  const res = await readTrip(request("GET", undefined, `?org_id=${ORG}`), { params: Promise.resolve({ tripId: "t1" }) });
  expect((await res.json()).readiness.ineligiblePlayers).toEqual([{ memberId: "owes", name: "Name owes", issues: ["dues_overdue"] }]);
});

it("fails, and doesn't guess, when the waivers can't be read", async () => {
  signInAs(db, "coach", "active", ORG, { type: "club_sports" });
  db.failOn.add("sports_waivers.select");
  expect((await ask()).status).toBeGreaterThanOrEqual(500);
});

it("names who isn't ready on the roster, with the reason", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ players: [{ id: "owes", name: "Name owes", eligible: false, issues: ["dues_overdue"] }] }))));
  render(<SportsEligibilitySummary orgId={ORG} />);
  expect((await screen.findByText(/Name owes/)).closest("li")?.textContent).toContain("Dues overdue");
});
