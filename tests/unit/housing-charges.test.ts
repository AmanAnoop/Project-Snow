import { describe, expect, it } from "vitest";
import {
  canMoveMaintenance,
  defaultTerm,
  isActiveOn,
  isSafePhotoUrl,
  monthsBetween,
  occupancySummary,
  planRentCharges,
  staysOverlap,
  termContaining,
  validateMoveDates,
  validateTerm,
  type AssignmentForRent,
  type Term,
} from "@/lib/housing-charges";

const spring: Term = { start: "2027-01-01", end: "2027-05-31", label: "Spring 2027" };
const a = (extra: Partial<AssignmentForRent> = {}): AssignmentForRent => ({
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

describe("terms", () => {
  it("finds the term around a day", () => {
    expect(termContaining("2027-03-15")).toMatchObject({ start: "2027-01-01", end: "2027-05-31", label: "Spring 2027" });
    expect(termContaining("2027-06-02").label).toBe("Summer 2027");
    expect(termContaining("2027-09-01").label).toBe("Fall 2027");
  });
  it("suggests next spring in December", () => {
    expect(defaultTerm("2026-12-12").label).toBe("Spring 2027");
    expect(defaultTerm("2026-10-01").label).toBe("Fall 2026");
  });
  it("validates", () => {
    expect(validateTerm({ start: "2027-01-01", end: "2027-05-31" })).toBeNull();
    expect(validateTerm({ start: "2027-05-31", end: "2027-01-01" })).toMatch(/end after/);
    expect(validateTerm({ start: "2027-02-30", end: "2027-05-31" })).toMatch(/Pick/);
    expect(validateTerm({ start: "2027-01-01", end: "2028-06-01" })).toMatch(/12 months/);
    expect(validateMoveDates("2027-02-01", "2027-01-01")).toMatch(/before move-in/);
    expect(validateMoveDates("2027-02-01", null)).toBeNull();
  });
  it("lists months across a year end", () => {
    expect(monthsBetween("2026-11-15", "2027-02-01")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });
});

describe("planRentCharges", () => {
  it("charges one per month on the org due day", () => {
    const { charges } = planRentCharges([a()], spring, { defaultDueDay: 5 });
    expect(charges.map((c) => c.period)).toEqual(["2027-01", "2027-02", "2027-03", "2027-04", "2027-05"]);
    expect(charges[1]).toMatchObject({ dueDate: "2027-02-05", amount: 500, note: "Room 101 · February 2027" });
  });

  it("uses the assignment's own due day and rent", () => {
    const { charges } = planRentCharges([a({ rentDueDay: 15, rentAmount: 425.5 })], spring, { defaultDueDay: 1 });
    expect(charges[0]).toMatchObject({ dueDate: "2027-01-15", amount: 425.5 });
  });

  it("clips to move-in and move-out; moving in after the due day makes it due on move-in", () => {
    const { charges } = planRentCharges([a({ moveIn: "2027-02-10", moveOut: "2027-04-02" })], spring, { defaultDueDay: 1 });
    expect(charges.map((c) => [c.period, c.dueDate])).toEqual([
      ["2027-02", "2027-02-10"],
      ["2027-03", "2027-03-01"],
      ["2027-04", "2027-04-01"],
    ]);
  });

  it("skips people not in the house this term and missing rent", () => {
    const { charges, skipped } = planRentCharges(
      [a({ id: "gone", moveOut: "2026-12-15" }), a({ id: "free", roomRent: null })],
      spring,
    );
    expect(charges).toEqual([]);
    expect(skipped.map((s) => s.assignmentId)).toEqual(["gone", "free"]);
  });

  it("never plans a period already charged", () => {
    const existing = new Set(["a1|2027-01", "a1|2027-02"]);
    const { charges, alreadyCharged } = planRentCharges([a()], spring, { existing });
    expect(charges.map((c) => c.period)).toEqual(["2027-03", "2027-04", "2027-05"]);
    expect(alreadyCharged).toBe(2);
  });

  it("semester rent is one charge, due on the first day of the stay", () => {
    const { charges } = planRentCharges([a({ rentPeriod: "semester", rentAmount: 2400, moveIn: "2027-01-12" })], spring);
    expect(charges).toEqual([{
      assignmentId: "a1", memberId: "m1", period: "term:2027-01-01", months: ["2027-01", "2027-02", "2027-03", "2027-04", "2027-05"], dueDate: "2027-01-12", amount: 2400, note: "Room 101 · Spring 2027",
    }]);
  });

  it("semester rent without an amount is the room rent times the months stayed", () => {
    const { charges } = planRentCharges([a({ rentPeriod: "semester", moveOut: "2027-03-20" })], spring);
    expect(charges[0].amount).toBe(1500);
  });

  it("clamps a due day to the month (and to 28)", () => {
    const { charges } = planRentCharges([a({ rentDueDay: 31 })], { start: "2027-02-01", end: "2027-02-28", label: "Feb" });
    expect(charges[0].dueDate).toBe("2027-02-28");
  });
});

describe("occupancy", () => {
  const rooms = [
    { id: "r1", room_number: "101", capacity: 2 },
    { id: "r2", room_number: "102", capacity: 1 },
  ];
  const assignments = [
    { id: "x1", room_id: "r1", member_id: "m1", move_in: "2026-08-20", move_out: null },
    { id: "x2", room_id: "r1", member_id: "m2", move_in: "2026-08-20", move_out: "2026-12-01" },
    { id: "x3", room_id: "r2", member_id: "m3", move_in: "2027-01-10", move_out: null },
  ];
  it("counts capacity, assigned, vacancies and members without a room", () => {
    const s = occupancySummary(rooms, assignments, ["m1", "m2", "m3", "m4"], "2026-12-12");
    expect(s).toMatchObject({ capacity: 3, assigned: 1, vacancies: 2, upcomingMoveIns: 1 });
    expect(s.rooms[0]).toMatchObject({ assigned: 1, vacancies: 1, overCapacity: false });
    expect(s.membersWithoutRoom).toEqual(["m2", "m4"]);
  });
  it("move-in and move-out days count as living there", () => {
    expect(isActiveOn({ move_in: "2026-12-12", move_out: null }, "2026-12-12")).toBe(true);
    expect(isActiveOn({ move_in: null, move_out: "2026-12-12" }, "2026-12-12")).toBe(true);
    expect(isActiveOn({ move_in: null, move_out: "2026-12-11" }, "2026-12-12")).toBe(false);
  });
  it("detects overlapping stays", () => {
    expect(staysOverlap({ move_in: "2027-01-01", move_out: null }, { move_in: null, move_out: "2027-01-01" })).toBe(true);
    expect(staysOverlap({ move_in: "2027-01-02", move_out: null }, { move_in: null, move_out: "2027-01-01" })).toBe(false);
  });
});

describe("maintenance", () => {
  it("moves open → in progress → done and allows reopening", () => {
    expect(canMoveMaintenance("open", "in_progress")).toBe(true);
    expect(canMoveMaintenance("in_progress", "resolved")).toBe(true);
    expect(canMoveMaintenance("resolved", "open")).toBe(true);
    expect(canMoveMaintenance("resolved", "in_progress")).toBe(false);
    expect(canMoveMaintenance("open", "open")).toBe(false);
  });
  it("only accepts https photo links", () => {
    expect(isSafePhotoUrl("https://x.com/a.jpg")).toBe(true);
    expect(isSafePhotoUrl("javascript:alert(1)")).toBe(false);
    expect(isSafePhotoUrl("")).toBe(true);
  });
});
