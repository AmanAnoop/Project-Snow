import { describe, expect, it } from "vitest";
import { assignRiderProblem, autoAssign, checkSeating, parseSeats } from "@/lib/trip-seating";
import { confirmProblem, waiverSummary } from "@/lib/trip-waivers";

const drivers = [
  { id: "d1", memberId: "m1", seats: 2, name: "Ava's car" },
  { id: "d2", memberId: "m2", seats: 1 },
];

describe("checkSeating", () => {
  it("is ok when everyone fits", () => {
    const r = checkSeating({
      drivers,
      riders: [{ memberId: "m3", driverId: "d1" }, { memberId: "m4", driverId: "d2" }],
      attending: ["m1", "m2", "m3", "m4", "m5"],
    });
    expect(r.ok).toBe(true);
    expect(r.unassigned).toEqual(["m5"]);
    expect(r.totalSeats).toBe(3);
    expect(r.seatsTaken).toBe(2);
    expect(r.seatsOpen).toBe(1);
    expect(r.drivers.find((d) => d.driverId === "d1")).toMatchObject({ riders: ["m3"], open: 1 });
  });

  it("flags a car over capacity", () => {
    const r = checkSeating({
      drivers,
      riders: [
        { memberId: "m3", driverId: "d2" },
        { memberId: "m4", driverId: "d2" },
      ],
    });
    expect(r.ok).toBe(false);
    expect(r.issues).toContainEqual({ kind: "over_capacity", driverId: "d2", seats: 1, riders: 2 });
    expect(r.seatsTaken).toBe(1);
    expect(r.seatsOpen).toBe(2);
  });

  it("flags a rider without a driver, or with a driver who left", () => {
    const r = checkSeating({
      drivers,
      riders: [{ memberId: "m3", driverId: null }, { memberId: "m4", driverId: "gone" }],
      attending: ["m1", "m2", "m3", "m4"],
    });
    expect(r.issues).toEqual([
      { kind: "rider_without_driver", memberId: "m3", driverId: null },
      { kind: "rider_without_driver", memberId: "m4", driverId: "gone" },
    ]);
    expect(r.unassigned).toEqual(["m3", "m4"]);
  });

  it("flags drivers riding and people not going", () => {
    const r = checkSeating({
      drivers,
      riders: [{ memberId: "m2", driverId: "d1" }, { memberId: "m9", driverId: "d1" }],
      attending: ["m1"],
    });
    expect(r.issues).toContainEqual({ kind: "driver_also_rider", memberId: "m2" });
    expect(r.issues).toContainEqual({ kind: "not_attending", memberId: "m9", role: "rider" });
    expect(r.issues).toContainEqual({ kind: "not_attending", memberId: "m2", role: "driver" });
  });
});

describe("assignRiderProblem", () => {
  const riders = [{ memberId: "m3", driverId: "d2" }];
  it("refuses a full car, a driver riding, and unknown drivers", () => {
    expect(assignRiderProblem({ drivers, riders, memberId: "m4", driverId: "d2" })).toMatch(/full/);
    expect(assignRiderProblem({ drivers, riders, memberId: "m2", driverId: "d1" })).toMatch(/driving/);
    expect(assignRiderProblem({ drivers, riders, memberId: "m1", driverId: "d1" })).toMatch(/own car/);
    expect(assignRiderProblem({ drivers, riders, memberId: "m4", driverId: "x" })).toMatch(/isn't on this trip/);
  });
  it("allows open seats and re-saving the same rider", () => {
    expect(assignRiderProblem({ drivers, riders, memberId: "m4", driverId: "d1" })).toBeNull();
    expect(assignRiderProblem({ drivers, riders, memberId: "m3", driverId: "d2" })).toBeNull();
  });
});

describe("autoAssign", () => {
  it("fills the emptiest car first and stops when seats run out", () => {
    const out = autoAssign({ drivers, riders: [], attending: ["m1", "m2", "m3", "m4", "m5", "m6"] });
    expect(out).toEqual([
      { memberId: "m3", driverId: "d1" },
      { memberId: "m4", driverId: "d1" },
      { memberId: "m5", driverId: "d2" },
    ]);
  });
});

describe("parseSeats", () => {
  it("accepts whole numbers 0-15", () => {
    expect(parseSeats("4")).toBe(4);
    expect(parseSeats(0)).toBe(0);
    expect(parseSeats(16)).toBeNull();
    expect(parseSeats("2.5")).toBeNull();
    expect(parseSeats("")).toBeNull();
  });
});

describe("trip waivers", () => {
  it("blocks confirming a member who hasn't signed", () => {
    expect(confirmProblem({ status: "attending", waiverFormId: "f", signed: false })).toMatch(/waiver/);
    expect(confirmProblem({ status: "attending", waiverFormId: "f", signed: true })).toBeNull();
    expect(confirmProblem({ status: "attending", waiverFormId: null, signed: false })).toBeNull();
    expect(confirmProblem({ status: "no_response", waiverFormId: null, signed: true })).toMatch(/going/);
  });
  it("summarizes who is going and signed", () => {
    const s = waiverSummary({
      waiverFormId: "f",
      rsvps: [
        { member_id: "a", status: "attending", confirmed_at: "x" },
        { member_id: "b", status: "attending" },
        { member_id: "c", status: "not_attending" },
      ],
      signedMemberIds: ["a", "c"],
    });
    expect(s).toEqual({ required: true, going: 2, signed: 1, missing: ["b"], confirmed: 1 });
  });
});
