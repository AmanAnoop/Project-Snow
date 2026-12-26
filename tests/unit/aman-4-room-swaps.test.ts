import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { planRentCharges, type AssignmentForRent, type Term } from "@/lib/housing-charges";
import { createFakeDb, fakeClient, writesTo, type FakeDb } from "./02-fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeClient(db, "user"),
  createServiceClient: async () => fakeClient(db, "service"),
}));
vi.mock("@/lib/budget-auto-sync", () => ({ triggerBudgetSyncForOrg: async () => {} }));
// The fake client has no paging; fetchAllRows has its own tests. One read is enough here.
vi.mock("@/lib/supabase/paging", () => ({
  fetchAllRows: async (build: () => PromiseLike<{ data: unknown[] | null; error: unknown }>) => {
    const { data, error } = await build();
    return error ? { data: null, error } : { data, error: null };
  },
}));

import { createHousingRentCharges } from "@/lib/housing-rent";

const spring: Term = { start: "2027-01-01", end: "2027-05-31", label: "Spring 2027" };
const stay = (extra: Partial<AssignmentForRent>): AssignmentForRent => ({
  id: "a1",
  memberId: "m1",
  roomNumber: "101",
  moveIn: null,
  moveOut: null,
  rentAmount: null,
  roomRent: 500,
  rentPeriod: "monthly",
  rentDueDay: null,
  ...extra,
});
const periodsOf = (charges: { memberId: string; period: string }[], member: string) =>
  charges.filter((c) => c.memberId === member).map((c) => c.period).sort();

describe("room swaps in the rent plan", () => {
  // Alex (101 → 102) and Blake (102 → 101) swap on March 16.
  const swap = [
    stay({ id: "alex-101", memberId: "alex", roomNumber: "101", moveIn: "2027-01-01", moveOut: "2027-03-15" }),
    stay({ id: "alex-102", memberId: "alex", roomNumber: "102", roomRent: 650, moveIn: "2027-03-16" }),
    stay({ id: "blake-102", memberId: "blake", roomNumber: "102", roomRent: 650, moveIn: "2027-01-01", moveOut: "2027-03-15" }),
    stay({ id: "blake-101", memberId: "blake", roomNumber: "101", moveIn: "2027-03-16" }),
  ];

  it("charges each person once a month, the swap month to the room they started it in", () => {
    const { charges, skipped } = planRentCharges(swap, spring);
    const months = ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05"];
    expect(periodsOf(charges, "alex")).toEqual(months);
    expect(periodsOf(charges, "blake")).toEqual(months);
    const march = (member: string) => charges.find((c) => c.memberId === member && c.period === "2027-03");
    expect(march("alex")).toMatchObject({ assignmentId: "alex-101", amount: 500 });
    expect(march("blake")).toMatchObject({ assignmentId: "blake-102", amount: 650 });
    expect(skipped).toEqual([
      { assignmentId: "alex-102", reason: "already charged for March 2027 in Room 101" },
      { assignmentId: "blake-101", reason: "already charged for March 2027 in Room 102" },
    ]);
  });

  it("the new room's rent starts the month after the swap", () => {
    const { charges } = planRentCharges(swap, spring);
    const april = charges.find((c) => c.memberId === "alex" && c.period === "2027-04");
    expect(april).toMatchObject({ assignmentId: "alex-102", amount: 650 });
  });

  it("gives the same plan whatever order the stays come in", () => {
    const forward = planRentCharges(swap, spring).charges;
    const backward = planRentCharges([...swap].reverse(), spring).charges;
    const key = (c: { assignmentId: string; period: string }) => `${c.assignmentId}|${c.period}`;
    expect(backward.map(key).sort()).toEqual(forward.map(key).sort());
  });

  it("a swap on the last day of a month charges nothing twice and skips nothing", () => {
    const { charges, skipped } = planRentCharges([
      stay({ id: "old", moveIn: "2027-01-01", moveOut: "2027-02-28" }),
      stay({ id: "new", roomNumber: "102", moveIn: "2027-03-01" }),
    ], spring);
    expect(periodsOf(charges, "m1")).toEqual(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05"]);
    expect(skipped).toEqual([]);
  });

  it("a swap made after March was posted doesn't charge March again", () => {
    const { charges, skipped, alreadyCharged } = planRentCharges(swap.slice(0, 2), spring, {
      existing: new Set(["alex-101|2027-01", "alex-101|2027-02", "alex-101|2027-03"]),
      chargedForMember: new Map([["alex|2027-01", "alex-101"], ["alex|2027-02", "alex-101"], ["alex|2027-03", "alex-101"]]),
    });
    expect(alreadyCharged).toBe(3);
    expect(charges.map((c) => `${c.assignmentId}|${c.period}`)).toEqual(["alex-102|2027-04", "alex-102|2027-05"]);
    expect(skipped).toEqual([{ assignmentId: "alex-102", reason: "already charged for March 2027 in Room 101" }]);
  });

  it("a charge held by a stay outside this run still counts", () => {
    const { charges, skipped } = planRentCharges([stay({ id: "new", moveIn: "2027-03-16" })], spring, {
      chargedForMember: new Map([["m1|2027-03", "gone"]]),
    });
    expect(charges.map((c) => c.period)).toEqual(["2027-04", "2027-05"]);
    expect(skipped).toEqual([{ assignmentId: "new", reason: "already charged for March 2027 in another room" }]);
  });

  it("charges a semester once per person when they swap mid-term", () => {
    const { charges, skipped } = planRentCharges([
      stay({ id: "first", rentPeriod: "semester", rentAmount: 2400, moveIn: "2027-01-10", moveOut: "2027-03-15" }),
      stay({ id: "second", roomNumber: "102", rentPeriod: "semester", rentAmount: 2600, moveIn: "2027-03-16" }),
    ], spring);
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({ assignmentId: "first", period: "term:2027-01-01", amount: 2400 });
    expect(skipped).toEqual([{ assignmentId: "second", reason: "already charged for Spring 2027 in Room 101" }]);
  });

  it("a semester at room rent and a swap in the same run charge each room for its own months", () => {
    const { charges, skipped } = planRentCharges([
      stay({ id: "first", rentPeriod: "semester", moveIn: "2027-01-01", moveOut: "2027-03-15" }),
      stay({ id: "second", roomNumber: "102", roomRent: 600, rentPeriod: "semester", moveIn: "2027-03-16" }),
    ], spring);
    expect(charges.map((c) => [c.assignmentId, c.amount])).toEqual([["first", 1500], ["second", 1200]]);
    expect(skipped).toEqual([]);
  });

  it("moving from semester rent to a monthly room charges no month of that term again", () => {
    const { charges, skipped } = planRentCharges([
      stay({ id: "sem", rentPeriod: "semester", rentAmount: 2400, moveIn: "2027-01-01", moveOut: "2027-03-15" }),
      stay({ id: "mon", roomNumber: "102", moveIn: "2027-03-16" }),
    ], spring, {
      existing: new Set(["sem|term:2027-01-01"]),
      chargedForMember: new Map([["m1|term:2027-01-01", "sem"]]),
    });
    expect(charges).toEqual([]);
    expect(skipped.map((x) => x.reason)).toEqual([
      "already charged for March 2027 in Room 101",
      "already charged for April 2027 in Room 101",
      "already charged for May 2027 in Room 101",
    ]);
  });

  it("moving from monthly rent to a semester room at room rent charges only the months left", () => {
    const { charges } = planRentCharges([
      stay({ id: "mon", moveIn: "2027-01-01", moveOut: "2027-02-20" }),
      stay({ id: "sem", roomNumber: "102", roomRent: 600, rentPeriod: "semester", moveIn: "2027-02-21" }),
    ], spring);
    expect(charges.map((c) => [c.assignmentId, c.period, c.amount])).toEqual([
      ["mon", "2027-01", 500], ["mon", "2027-02", 500], ["sem", "term:2027-01-01", 1800],
    ]);
  });

  it("a set semester price that would overlap months already charged is left to the officer", () => {
    const { charges, skipped } = planRentCharges([
      stay({ id: "mon", moveIn: "2027-01-01", moveOut: "2027-02-20" }),
      stay({ id: "sem", roomNumber: "102", rentPeriod: "semester", rentAmount: 2600, moveIn: "2027-02-21" }),
    ], spring);
    expect(charges.map((c) => c.assignmentId)).toEqual(["mon", "mon"]);
    expect(skipped).toEqual([{ assignmentId: "sem", reason: "the set Spring 2027 price can't be split, so charge March 2027, April 2027, May 2027 for Room 102 by hand" }]);
  });

  it("a month charged on a room that was since removed still counts", () => {
    const { charges, skipped } = planRentCharges([stay({ id: "new", moveIn: "2027-01-01" })], spring, {
      chargedForMember: new Map([["m1|2027-01", ""], ["m1|2027-02", ""]]),
    });
    expect(charges.map((c) => c.period)).toEqual(["2027-03", "2027-04", "2027-05"]);
    expect(skipped.map((x) => x.reason)).toEqual([
      "already charged for January 2027 in another room",
      "already charged for February 2027 in another room",
    ]);
  });

  it("a by-hand reason names only months no later room has charged", () => {
    const { charges, skipped } = planRentCharges([
      stay({ id: "a", moveIn: "2027-01-01", moveOut: "2027-02-10" }),
      stay({ id: "b", roomNumber: "102", rentPeriod: "semester", rentAmount: 2000, moveIn: "2027-02-11", moveOut: "2027-03-10" }),
      stay({ id: "c", roomNumber: "103", moveIn: "2027-03-11" }),
    ], spring);
    expect(charges.map((c) => `${c.assignmentId}|${c.period}`)).toEqual([
      "a|2027-01", "a|2027-02", "c|2027-03", "c|2027-04", "c|2027-05",
    ]);
    expect(skipped).toEqual([{ assignmentId: "b", reason: "already charged for Spring 2027 in Room 101 and Room 103" }]);
  });

  it("a semester posted at room rent covers only the months it charged", () => {
    const { charges } = planRentCharges([
      stay({ id: "sem", rentPeriod: "semester", moveIn: "2027-01-01", moveOut: "2027-03-15" }),
      stay({ id: "mon", roomNumber: "102", moveIn: "2027-03-16" }),
    ], spring, {
      existing: new Set(["sem|term:2027-01-01"]),
      chargedForMember: new Map([["m1|term:2027-01-01", "sem"]]),
      semesterAmounts: new Map([["m1|term:2027-01-01", 1500]]),
    });
    expect(charges.map((c) => `${c.assignmentId}|${c.period}`)).toEqual(["mon|2027-04", "mon|2027-05"]);
  });

  it("the daily run sees a set-price semester that ended in an earlier month", () => {
    const may: Term = { start: "2027-05-01", end: "2027-05-31", label: "May 2027" };
    const { charges, skipped } = planRentCharges([stay({ id: "mon", roomNumber: "102", moveIn: "2027-04-10" })], may, {
      chargedForMember: new Map([["m1|term:2027-01-01", "gone"]]),
      semesterAmounts: new Map([["m1|term:2027-01-01", 2000]]),
    });
    expect(charges).toEqual([]);
    expect(skipped).toEqual([{ assignmentId: "mon", reason: "already charged for May 2027 in another room" }]);
  });

  it("two different people in the same room in the same month are each charged", () => {
    const { charges, skipped } = planRentCharges([
      stay({ id: "out", memberId: "m1", moveOut: "2027-03-10" }),
      stay({ id: "in", memberId: "m2", moveIn: "2027-03-11" }),
    ], spring);
    expect(charges.filter((c) => c.period === "2027-03").map((c) => c.memberId).sort()).toEqual(["m1", "m2"]);
    expect(skipped).toEqual([]);
  });
});

describe("posting rent after a swap", () => {
  const ORG = "11111111-1111-4111-8111-111111111111";
  const room = (n: string, rent: number) => ({ room_number: n, monthly_rent: rent, org_id: ORG });

  beforeEach(() => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder-service-key");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://placeholder.supabase.co");
    db = createFakeDb();
    db.tables = {
      organizations: [{ id: ORG, settings: {} }],
      org_members: [{ org_id: ORG, user_id: "u1", role: "treasurer", status: "active" }],
      housing_assignments: [
        { id: "old", member_id: "p1", room_id: "r1", move_in: "2027-01-01", move_out: "2027-03-15", rent_amount: null, rent_period: "monthly", rent_due_day: 1, housing_rooms: room("1", 500) },
        { id: "new", member_id: "p1", room_id: "r2", move_in: "2027-03-16", move_out: null, rent_amount: null, rent_period: "monthly", rent_due_day: 1, housing_rooms: room("2", 600) },
      ],
      payment_items: [{ id: "item", org_id: ORG, category: "housing", title: "Housing rent" }],
      payments: ["2027-01", "2027-02", "2027-03"].map((period, i) => ({
        id: `pay-${i}`, org_id: ORG, member_id: "p1", housing_assignment_id: "old", rent_period: period,
      })),
    };
  });

  afterEach(() => vi.unstubAllEnvs());

  it("charges only the months after the swap", async () => {
    const asUser = fakeClient(db, "user") as unknown as SupabaseClient;
    const result = await createHousingRentCharges(asUser, ORG, { term: spring, actorId: "u1" });
    expect(result).toMatchObject({ created: 2, skipped: 3, failed: 0 });
    const posted = writesTo(db, "payments").flatMap((w) => [w.values].flat()) as Array<Record<string, unknown>>;
    expect(posted.map((p) => `${p.housing_assignment_id}|${p.rent_period}|${p.amount}`)).toEqual(["new|2027-04|600", "new|2027-05|600"]);
    expect(result.notCharged).toEqual([{ assignmentId: "new", reason: "already charged for March 2027 in Room 1" }]);
  });

  it("the daily run leaves the swap month to the room the member started it in", async () => {
    const march: Term = { start: "2027-03-01", end: "2027-03-31", label: "March 2027" };
    db.tables.payments = [];
    db.tables.housing_assignments[0].rent_due_day = 15;
    const asService = fakeClient(db, "service") as unknown as SupabaseClient;
    const onFirst = await createHousingRentCharges(asService, ORG, { term: march, filterDueDay: 1 });
    expect(onFirst.created).toBe(0);
    const onFifteenth = await createHousingRentCharges(asService, ORG, { term: march, filterDueDay: 15 });
    expect(onFifteenth.created).toBe(1);
    const posted = writesTo(db, "payments").flatMap((w) => [w.values].flat()) as Array<Record<string, unknown>>;
    expect(posted.map((p) => `${p.housing_assignment_id}|${p.rent_period}|${p.amount}`)).toEqual(["old|2027-03|500"]);
  });

  it("the daily run doesn't charge a month a set-price semester already paid for", async () => {
    const may: Term = { start: "2027-05-01", end: "2027-05-31", label: "May 2027" };
    db.tables.housing_assignments = [db.tables.housing_assignments[1]];
    db.tables.payments = [{ id: "pay-term", org_id: ORG, member_id: "p1", housing_assignment_id: null, rent_period: "term:2027-01-01", amount: 2000 }];
    const asService = fakeClient(db, "service") as unknown as SupabaseClient;
    const result = await createHousingRentCharges(asService, ORG, { term: may, filterDueDay: 1 });
    expect(result.created).toBe(0);
    expect(writesTo(db, "payments")).toEqual([]);
  });

  it("stops without charging when it can't read the rent already posted", async () => {
    db.failOn.add("payments.select");
    const asUser = fakeClient(db, "user") as unknown as SupabaseClient;
    const result = await createHousingRentCharges(asUser, ORG, { term: spring, actorId: "u1" });
    expect(result).toMatchObject({ created: 0, failed: 1, message: "Couldn't check the rent already posted. Try again." });
    expect(writesTo(db, "payments")).toEqual([]);
  });
});
