/**
 * Trip seating: drivers (members with a car and a number of passenger seats)
 * and riders assigned to them.
 *
 * `seats` is the number of PASSENGER seats; the driver is not counted.
 * Everyone attending who is neither driving nor riding is "unassigned".
 *
 * Pure: the API, the trip page and tests use the same checks.
 */

export interface SeatDriver {
  /** greek_trip_drivers.id */
  id: string;
  memberId: string;
  seats: number;
  name?: string;
}

export interface SeatRider {
  memberId: string;
  /** greek_trip_drivers.id, or null when not in a car yet. */
  driverId: string | null;
  name?: string;
}

export type SeatingIssue =
  | { kind: "over_capacity"; driverId: string; seats: number; riders: number }
  | { kind: "rider_without_driver"; memberId: string; driverId: string | null }
  | { kind: "driver_also_rider"; memberId: string }
  | { kind: "not_attending"; memberId: string; role: "driver" | "rider" };

export interface DriverLoad {
  driverId: string;
  memberId: string;
  seats: number;
  riders: string[];
  open: number;
}

export interface SeatingCheck {
  ok: boolean;
  issues: SeatingIssue[];
  drivers: DriverLoad[];
  /** Attending members with no seat (not driving, not riding a valid driver). */
  unassigned: string[];
  totalSeats: number;
  seatsTaken: number;
  seatsOpen: number;
}

export const MAX_SEATS = 15;

/** A passenger seat count from a form field: whole number 0–15, else null. */
export function parseSeats(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > MAX_SEATS) return null;
  return n;
}

/**
 * Check the seating plan. `attending` (member ids) limits who should be in a
 * car; leave it out to skip the attendance check.
 */
export function checkSeating(input: {
  drivers: SeatDriver[];
  riders: SeatRider[];
  attending?: string[];
}): SeatingCheck {
  const issues: SeatingIssue[] = [];
  const byId = new Map(input.drivers.map((d) => [d.id, d]));
  const driverMembers = new Set(input.drivers.map((d) => d.memberId));
  const attending = input.attending ? new Set(input.attending) : null;

  const loads = new Map<string, string[]>();
  for (const d of input.drivers) loads.set(d.id, []);

  const seated = new Set<string>();
  for (const r of input.riders) {
    if (driverMembers.has(r.memberId)) {
      issues.push({ kind: "driver_also_rider", memberId: r.memberId });
      continue;
    }
    if (!r.driverId || !byId.has(r.driverId)) {
      issues.push({ kind: "rider_without_driver", memberId: r.memberId, driverId: r.driverId });
      continue;
    }
    loads.get(r.driverId)!.push(r.memberId);
    seated.add(r.memberId);
    if (attending && !attending.has(r.memberId)) {
      issues.push({ kind: "not_attending", memberId: r.memberId, role: "rider" });
    }
  }

  const drivers: DriverLoad[] = input.drivers.map((d) => {
    const riders = loads.get(d.id) ?? [];
    if (riders.length > d.seats) {
      issues.push({ kind: "over_capacity", driverId: d.id, seats: d.seats, riders: riders.length });
    }
    if (attending && !attending.has(d.memberId)) {
      issues.push({ kind: "not_attending", memberId: d.memberId, role: "driver" });
    }
    return { driverId: d.id, memberId: d.memberId, seats: d.seats, riders, open: Math.max(0, d.seats - riders.length) };
  });

  const unassigned = (input.attending ?? []).filter((id) => !driverMembers.has(id) && !seated.has(id));
  const totalSeats = drivers.reduce((s, d) => s + d.seats, 0);
  const seatsTaken = drivers.reduce((s, d) => s + Math.min(d.seats, d.riders.length), 0);

  return {
    ok: issues.length === 0,
    issues,
    drivers,
    unassigned,
    totalSeats,
    seatsTaken,
    seatsOpen: Math.max(0, totalSeats - seatsTaken),
  };
}

/**
 * Why a rider can't be put in this car, or null if they can.
 * Moving a rider who is already in this car is always fine.
 */
export function assignRiderProblem(input: {
  drivers: SeatDriver[];
  riders: SeatRider[];
  memberId: string;
  driverId: string;
}): string | null {
  const driver = input.drivers.find((d) => d.id === input.driverId);
  if (!driver) return "That driver isn't on this trip.";
  if (driver.memberId === input.memberId) return "A driver can't ride in their own car.";
  if (input.drivers.some((d) => d.memberId === input.memberId)) {
    return "This member is driving. Remove them as a driver first.";
  }
  const inCar = input.riders.filter((r) => r.driverId === driver.id && r.memberId !== input.memberId).length;
  if (inCar >= driver.seats) {
    return `${driver.name ?? "This car"} is full (${driver.seats} seat${driver.seats === 1 ? "" : "s"}).`;
  }
  return null;
}

/**
 * Fill open seats with unassigned members, in the order given, emptiest car
 * first. Returns the new assignments only (memberId → driverId).
 */
export function autoAssign(input: {
  drivers: SeatDriver[];
  riders: SeatRider[];
  attending: string[];
}): Array<{ memberId: string; driverId: string }> {
  const check = checkSeating(input);
  const open = check.drivers
    .filter((d) => d.open > 0)
    .map((d) => ({ driverId: d.driverId, open: d.open }));
  const out: Array<{ memberId: string; driverId: string }> = [];
  for (const memberId of check.unassigned) {
    open.sort((a, b) => b.open - a.open);
    const car = open[0];
    if (!car || car.open <= 0) break;
    out.push({ memberId, driverId: car.driverId });
    car.open -= 1;
  }
  return out;
}
