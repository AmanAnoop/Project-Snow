import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));
// lib/attendance-points builds its own server client.
vi.mock("@supabase/supabase-js", () => ({ createClient: () => fakeClient(db, "service") }));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));

import { POST as chargeGreekTrip } from "@/app/api/greek/travel/[tripId]/charges/route";
import { POST as chargeSportsTrip } from "@/app/api/sports/travel/[tripId]/charges/route";
import { POST as addObligation } from "@/app/api/standards/obligations/route";
import { saveEligibilityMin } from "@/lib/attendance-points";
import { createHousingRentCharges } from "@/lib/housing-rent";

const ORG = "11111111-1111-4111-8111-111111111111";
const CASE = "22222222-2222-4222-8222-222222222222";
const TRIP = "33333333-3333-4333-8333-333333333333";

function signInAs(role: string, status = "active", type = "fraternity") {
  db.tables.org_members = [{ org_id: ORG, user_id: "u1", role, status, organizations: { type, settings: {} } }];
}
const asUser = () => fakeClient(db, "user") as unknown as SupabaseClient;
const asService = () => fakeClient(db, "service") as unknown as SupabaseClient;
const request = (body: Record<string, unknown>) =>
  new Request("https://t.test/api", { method: "POST", body: JSON.stringify({ orgId: ORG, ...body }) });
const trip = { params: Promise.resolve({ tripId: TRIP }) };
const chargeClients = () => [...writesTo(db, "payment_items"), ...writesTo(db, "payments")].map((w) => w.client);

beforeEach(() => {
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder-service-key");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://placeholder.supabase.co");
  db = createFakeDb();
  db.tables = {
    organizations: [{ id: ORG, settings: { points_eligibility_min: 50, platform_suspended: false } }],
    greek_travel_trips: [{ id: TRIP, org_id: ORG, name: "Formal", cost_per_member: 80, start_date: "2027-03-01" }],
    greek_trip_rsvps: [{ trip_id: TRIP, member_id: "p1", status: "attending" }],
    sports_travel_trips: [{ id: TRIP, org_id: ORG, title: "Nationals", cost_per_player: 120, departure_date: "2027-04-01" }],
    sports_travel_roster: [{ trip_id: TRIP, member_id: "p1" }],
    standards_cases: [{ id: CASE, org_id: ORG, respondent_id: "p1" }],
    housing_assignments: [{
      id: "a1", member_id: "p1", room_id: "r1", move_in: "2027-01-01", move_out: null,
      rent_amount: 500, rent_period: "monthly", rent_due_day: 1,
      housing_rooms: { room_number: "1", monthly_rent: 500, org_id: ORG },
    }],
  };
});

afterEach(() => vi.unstubAllEnvs());

describe("trip charges", () => {
  it("a captain can charge a team trip, through the server", async () => {
    signInAs("captain", "active", "club_sports");
    expect((await chargeSportsTrip(request({}), trip)).status).toBe(201);
    expect(chargeClients()).toEqual(["service", "service"]);
  });

  it("a treasurer can charge a chapter trip, through the server", async () => {
    signInAs("treasurer");
    expect((await chargeGreekTrip(request({}), trip)).status).toBe(201);
    expect(chargeClients()).toEqual(["service", "service"]);
  });

  // Who may charge a team trip: manage_travel or manage_payments.
  it.each([
    ["captain", 201],
    ["travel_coordinator", 201],
    ["treasurer", 201],
    ["player", 403],
    ["equipment_manager", 403],
  ] as const)("a team's %s gets %i when charging a trip", async (role, status) => {
    signInAs(role, "active", "club_sports");
    expect((await chargeSportsTrip(request({}), trip)).status).toBe(status);
    expect(chargeClients()).toEqual(status === 201 ? ["service", "service"] : []);
  });

  it.each([
    ["vice_president", 201],
    ["treasurer", 201],
    ["travel_coordinator", 201],
    ["social_chair", 403],
    ["general_member", 403],
  ] as const)("a chapter's %s gets %i when charging a trip", async (role, status) => {
    signInAs(role);
    expect((await chargeGreekTrip(request({}), trip)).status).toBe(status);
    expect(chargeClients()).toEqual(status === 201 ? ["service", "service"] : []);
  });

  it.each(["pending_invite", "removed", "suspended"])("someone whose membership is %s cannot charge anyone", async (status) => {
    signInAs("captain", status, "club_sports");
    expect((await chargeSportsTrip(request({}), trip)).status).toBe(403);
    signInAs("treasurer", status);
    expect((await chargeGreekTrip(request({}), trip)).status).toBe(403);
    expect(db.writes).toEqual([]);
  });

  it.each(["payment_items.select", "payments.select"])("charges nobody when %s fails, so no one is charged twice", async (failure) => {
    db.failOn.add(failure);
    signInAs("captain", "active", "club_sports");
    expect((await chargeSportsTrip(request({}), trip)).status).toBe(500);
    signInAs("treasurer");
    expect((await chargeGreekTrip(request({}), trip)).status).toBe(500);
    expect(writesTo(db, "payments")).toEqual([]);
  });

  it("says so when an existing trip charge can't be updated", async () => {
    signInAs("treasurer");
    db.tables.payment_items = [{ id: "i1", org_id: ORG, greek_trip_id: TRIP }];
    db.failOn.add("payment_items.update");
    expect((await chargeGreekTrip(request({}), trip)).status).toBe(500);
    expect(writesTo(db, "payments")).toEqual([]);
  });
});

describe("fines", () => {
  const fine = { caseId: CASE, kind: "fine", description: "Missed chapter", amount: 40 };

  it("a standards chair can add one, and the server writes the charge", async () => {
    signInAs("standards_chair");
    expect((await addObligation(request(fine))).status).toBe(201);
    expect(chargeClients()).toEqual(["service", "service"]);
    expect(db.tables.sanction_obligations[0].payment_id).toBe(db.tables.payments[0].id);
  });

  it("takes the charge back when the fine can't be saved on the case", async () => {
    signInAs("standards_chair");
    db.failOn.add("sanction_obligations.insert");
    expect((await addObligation(request(fine))).status).toBe(500);
    expect(db.tables.payments).toEqual([]);
  });

  it.each(["payment_items.select", "payment_items.insert"])("charges nothing when %s fails", async (failure) => {
    signInAs("standards_chair");
    db.failOn.add(failure);
    expect((await addObligation(request(fine))).status).toBe(500);
    expect(writesTo(db, "payments")).toEqual([]);
  });

  it("a PR chair or an invited standards chair cannot", async () => {
    signInAs("pr_chair");
    expect((await addObligation(request(fine))).status).toBe(403);
    signInAs("standards_chair", "pending_invite");
    expect((await addObligation(request(fine))).status).toBe(403);
    expect(db.writes).toEqual([]);
  });
});

describe("rent", () => {
  const term = { start: "2027-01-01", end: "2027-01-31", label: "January" };

  it("a treasurer's rent run is written by the server", async () => {
    signInAs("treasurer");
    const result = await createHousingRentCharges(asUser(), ORG, { term, actorId: "u1" });
    expect(result).toMatchObject({ created: 1, failed: 0 });
    expect(chargeClients()).toEqual(["service", "service"]);
  });

  it.each([["pr_chair", "active"], ["treasurer", "pending_invite"], ["treasurer", "suspended"]])("%s (%s) cannot post rent", async (role, status) => {
    signInAs(role, status);
    const result = await createHousingRentCharges(asUser(), ORG, { term, actorId: "u1" });
    expect(result.created).toBe(0);
    expect(result.failed).toBeGreaterThan(0);
    expect(result.message).toBe("Only housing and finance officers can post rent.");
    expect(db.writes).toEqual([]);
  });

  it("the scheduled run, which has no person, still posts", async () => {
    const result = await createHousingRentCharges(asService(), ORG, { term, filterDueDay: 1 });
    expect(result.created).toBe(1);
  });
});

describe("the points minimum", () => {
  it("an events officer can save it through the server, leaving other settings alone", async () => {
    signInAs("pr_chair");
    expect(await saveEligibilityMin(asUser(), ORG, 75)).toEqual({});
    expect(writesTo(db, "organizations").map((w) => w.client)).toEqual(["service"]);
    expect(db.tables.organizations[0].settings).toEqual({ points_eligibility_min: 75, platform_suspended: false });
  });

  it.each([["general_member", "active"], ["president", "pending_invite"], ["president", "removed"], ["president", "suspended"]])("%s (%s) cannot", async (role, status) => {
    signInAs(role, status);
    expect((await saveEligibilityMin(asUser(), ORG, 75)).error).toBe("You don't have permission to change the points minimum.");
    expect(db.writes).toEqual([]);
  });

  it("a member with a points seat can", async () => {
    signInAs("general_member");
    db.seats = ["manage_events"];
    expect(await saveEligibilityMin(asUser(), ORG, 75)).toEqual({});
  });

  it("is refused when access can't be checked", async () => {
    signInAs("president");
    db.failOn.add("rpc.has_permission");
    expect((await saveEligibilityMin(asUser(), ORG, 75)).error).toBeTruthy();
    expect(db.writes).toEqual([]);
  });

  it("nobody signed in cannot", async () => {
    signInAs("president");
    db.userId = null;
    expect((await saveEligibilityMin(asUser(), ORG, 75)).error).toBeTruthy();
    expect(db.writes).toEqual([]);
  });
});
