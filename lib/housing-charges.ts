/**
 * Housing rent schedule and occupancy — pure logic, no database.
 *
 * Rent is charged from room assignments into `payments` (payment item
 * "Housing rent", category `housing`), one charge per assignment per period.
 * The period key is what the unique index `uq_payments_housing_rent_period`
 * (migration 087) is built on, so re-running a semester never doubles a charge:
 *   monthly  → "2027-02"
 *   semester → "term:2027-01-01"   (the term's first day)
 *
 * All dates are date-only keys (YYYY-MM-DD) in the chapter's time zone —
 * "today" comes from `todayInZone(orgTimeZone)`; nothing here reads a clock.
 * Monthly rent is charged in full for every month the stay overlaps the term
 * (no proration). A semester charge uses the assignment's rent amount, or the
 * room's monthly rent × the months the stay overlaps the term.
 *
 * Moves and swaps: a member who changes rooms has two stays. Each month is
 * charged once per member, to the stay they start that month in. A semester
 * charge covers the whole term when it has a set price, and the months it was
 * charged for when it is room rent × months. The months are saved with the
 * charge, and the database holds one charge per member and month (migration
 * 288). A later stay is charged only for months nobody has charged yet; whatever it can't charge is listed as not
 * charged with the reason, so an officer can settle it by hand. A move never
 * adds a second charge for the same month by itself.
 */

export type RentPeriod = "monthly" | "semester";

export interface Term {
  start: string;
  end: string;
  label: string;
}

export interface AssignmentForRent {
  id: string;
  memberId: string;
  roomNumber?: string | null;
  moveIn: string | null;
  moveOut: string | null;
  /** Per-month (monthly) or per-semester (semester) rent; null → room rent. */
  rentAmount: number | null;
  /** The room's monthly rent. */
  roomRent: number | null;
  rentPeriod: RentPeriod;
  rentDueDay: number | null;
}

export interface PlannedCharge {
  assignmentId: string;
  memberId: string;
  period: string;
  /** The months this charge covers, saved with it. */
  months: string[];
  dueDate: string;
  amount: number;
  note: string;
}

export interface SkippedAssignment {
  assignmentId: string;
  reason: string;
}

const KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function isDateKey(v: unknown): v is string {
  if (typeof v !== "string" || !KEY_RE.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const maxKey = (a: string, b: string) => (a > b ? a : b);
const minKey = (a: string, b: string) => (a < b ? a : b);

/** Spring (Jan–May), Summer (Jun–Jul) or Fall (Aug–Dec) containing `today`. */
export function termContaining(today: string): Term {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  if (m <= 5) return { start: `${y}-01-01`, end: `${y}-05-31`, label: `Spring ${y}` };
  if (m <= 7) return { start: `${y}-06-01`, end: `${y}-07-31`, label: `Summer ${y}` };
  return { start: `${y}-08-01`, end: `${y}-12-31`, label: `Fall ${y}` };
}

/** The term to bill by default: the current one, or the next once the current is past its last month. */
export function defaultTerm(today: string): Term {
  const current = termContaining(today);
  // In December, Fall is nearly over: suggest Spring.
  if (today.slice(5, 7) === "12") return termContaining(`${Number(today.slice(0, 4)) + 1}-01-01`);
  return current;
}

export function validateTerm(term: { start: unknown; end: unknown }): string | null {
  if (!isDateKey(term.start) || !isDateKey(term.end)) return "Pick a start and end date for the semester.";
  if (term.end < term.start) return "The semester has to end after it starts.";
  const months = monthsBetween(term.start, term.end);
  if (months.length > 12) return "A semester can't be longer than 12 months.";
  return null;
}

export function validateMoveDates(moveIn: string | null | undefined, moveOut: string | null | undefined): string | null {
  if (moveIn && !isDateKey(moveIn)) return "Move-in must be a date.";
  if (moveOut && !isDateKey(moveOut)) return "Move-out must be a date.";
  if (moveIn && moveOut && moveOut < moveIn) return "Move-out can't be before move-in.";
  return null;
}

/** Months (as "YYYY-MM") from the month of `start` to the month of `end`. */
export function monthsBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let y = Number(start.slice(0, 4));
  let m = Number(start.slice(5, 7));
  const endY = Number(end.slice(0, 4));
  const endM = Number(end.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${pad(m)}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    if (out.length > 120) break;
  }
  return out;
}

export function monthLabel(period: string): string {
  return `${MONTHS[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;
}

/** The part of [start, end] the stay covers, or null when it doesn't overlap. */
export function stayOverlap(
  a: Pick<AssignmentForRent, "moveIn" | "moveOut">,
  start: string,
  end: string,
): { start: string; end: string } | null {
  const s = a.moveIn ? maxKey(start, a.moveIn) : start;
  const e = a.moveOut ? minKey(end, a.moveOut) : end;
  return s <= e ? { start: s, end: e } : null;
}

export function semesterPeriodKey(term: Pick<Term, "start">): string {
  return `term:${term.start}`;
}

function clampDueDay(day: number | null | undefined, fallback: number): number {
  const d = Number(day ?? fallback);
  if (!Number.isFinite(d)) return 1;
  return Math.min(28, Math.max(1, Math.round(d)));
}

function money(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Plan the rent charges for a term. `existing` holds `${assignmentId}|${period}`
 * keys already charged; those are skipped (the database refuses them anyway).
 */
export function planRentCharges(
  assignments: AssignmentForRent[],
  term: Term,
  options: {
    defaultDueDay?: number;
    existing?: Set<string>;
    /**
     * `${memberId}|YYYY-MM` for every month the member is already charged for,
     * mapped to the assignment that holds the charge ("" when its room was
     * removed). These are the months saved with each charge, so a price that
     * changed since makes no difference. Include the stay's own charges too.
     */
    chargedMonths?: Map<string, string>;
    /**
     * True for a month an older semester charge may already cover, until a
     * person has confirmed that charge's months (migration 296). Not charged.
     */
    unconfirmed?: (memberId: string, month: string) => boolean;
  } = {},
): { charges: PlannedCharge[]; skipped: SkippedAssignment[]; alreadyCharged: number } {
  const charges: PlannedCharge[] = [];
  const skipped: SkippedAssignment[] = [];
  let alreadyCharged = 0;
  const existing = options.existing ?? new Set<string>();
  const orgDueDay = clampDueDay(options.defaultDueDay, 1);
  const roomOf = (x: AssignmentForRent) => (x.roomNumber ? `Room ${x.roomNumber}` : "Room");
  const termMonths = monthsBetween(term.start, term.end);
  const termKey = semesterPeriodKey(term);

  // member|YYYY-MM → the room whose charge covers that month for that member.
  const heldBy = new Map<string, string>();
  const holdMonths = (memberId: string, months: string[], room: string) => {
    for (const month of months) {
      const key = `${memberId}|${month}`;
      if (!heldBy.has(key)) heldBy.set(key, room);
    }
  };
  // Months already charged on any of the member's stays, or on a room since removed.
  for (const [key, holderId] of options.chargedMonths ?? []) {
    const cut = key.indexOf("|");
    const month = key.slice(cut + 1);
    if (!termMonths.includes(month)) continue;
    const holder = assignments.find((x) => x.id === holderId);
    holdMonths(key.slice(0, cut), [month], holder ? roomOf(holder) : "another room");
  }
  /** Set-price semester stays that couldn't be charged in full; their reason is written last. */
  const splitTerms: Array<{ stay: AssignmentForRent; months: string[] }> = [];

  const chargeMonth = (a: AssignmentForRent, stay: { start: string }, period: string, amount: number, room: string) => {
    holdMonths(a.memberId, [period], room);
    const dueDay = clampDueDay(a.rentDueDay, orgDueDay);
    const due = `${period}-${pad(Math.min(dueDay, lastDayOfMonth(Number(period.slice(0, 4)), Number(period.slice(5, 7)))))}`;
    // Moving in after the due day (or a term that starts mid-month): due on the first day of the stay.
    const monthStayStart = maxKey(stay.start, `${period}-01`);
    charges.push({
      assignmentId: a.id,
      memberId: a.memberId,
      period,
      months: [period],
      dueDate: maxKey(due, monthStayStart),
      amount: money(amount),
      note: `${room} · ${monthLabel(period)}`,
    });
  };

  // Earlier stays first, so a member's first room of the month (or term) holds the charge.
  const ordered = [...assignments].sort((x, y) => (x.moveIn ?? "").localeCompare(y.moveIn ?? ""));

  for (const a of ordered) {
    const stay = stayOverlap(a, term.start, term.end);
    if (!stay) {
      skipped.push({ assignmentId: a.id, reason: "Not living in the house this semester" });
      continue;
    }
    const room = roomOf(a);
    const stayMonths = monthsBetween(stay.start, stay.end);
    const heldMonth = (month: string) => heldBy.get(`${a.memberId}|${month}`);
    const unsure = stayMonths.filter((month) => !heldMonth(month) && options.unconfirmed?.(a.memberId, month));
    const waitForCheck = () => skipped.push({
      assignmentId: a.id,
      reason: `${unsure.map(monthLabel).join(", ")} may already be on an older rent charge. Its months have to be confirmed first`,
    });

    if (a.rentPeriod === "semester") {
      const flat = a.rentAmount != null;
      if (!((flat ? Number(a.rentAmount) : Number(a.roomRent ?? 0)) > 0)) {
        skipped.push({ assignmentId: a.id, reason: "No rent amount set" });
        continue;
      }
      if (existing.has(`${a.id}|${termKey}`)) {
        alreadyCharged += 1;
        // The stay changed after its semester was posted. Months it gained are
        // charged one by one at room rent. A set price already covers the term.
        if (!flat && options.chargedMonths) {
          if (unsure.length > 0) { waitForCheck(); continue; }
          for (const month of stayMonths.filter((x) => !heldMonth(x))) chargeMonth(a, stay, month, Number(a.roomRent), room);
        }
        continue;
      }
      if (unsure.length > 0) { waitForCheck(); continue; }
      const free = stayMonths.filter((month) => !heldMonth(month));
      const firstHeld = stayMonths.map(heldMonth).find(Boolean);
      if (free.length === 0) {
        skipped.push({ assignmentId: a.id, reason: `already charged for ${term.label} in ${firstHeld}` });
        continue;
      }
      // A set semester price covers the rest of the term from when the stay
      // starts, also after they move out, and can't be split. When any of those
      // months is already charged it is left to the officer.
      if (flat && termMonths.some((month) => month >= stayMonths[0] && heldMonth(month))) {
        splitTerms.push({ stay: a, months: stayMonths });
        continue;
      }
      // A set price covers the whole term; room rent covers the months it was charged for.
      const covers = flat ? termMonths.filter((month) => !heldMonth(month)) : free;
      holdMonths(a.memberId, covers, room);
      charges.push({
        assignmentId: a.id,
        memberId: a.memberId,
        period: termKey,
        months: covers,
        dueDate: stay.start,
        amount: money(flat ? Number(a.rentAmount) : Number(a.roomRent) * free.length),
        note: `${room} · ${term.label}`,
      });
      continue;
    }

    const monthly = a.rentAmount != null ? Number(a.rentAmount) : Number(a.roomRent ?? 0);
    if (!(monthly > 0)) {
      skipped.push({ assignmentId: a.id, reason: "No rent amount set" });
      continue;
    }
    if (unsure.some((period) => !existing.has(`${a.id}|${period}`))) waitForCheck();
    for (const period of stayMonths) {
      if (existing.has(`${a.id}|${period}`)) { alreadyCharged += 1; continue; }
      if (unsure.includes(period)) continue;
      const other = heldMonth(period);
      if (other) {
        skipped.push({ assignmentId: a.id, reason: `already charged for ${monthLabel(period)} in ${other}` });
        continue;
      }
      chargeMonth(a, stay, period, monthly, room);
    }
  }

  // Written after every stay is planned, so the reason names only what is still uncharged.
  for (const { stay: a, months } of splitTerms) {
    const left = months.filter((month) => !heldBy.has(`${a.memberId}|${month}`));
    const rooms = [...new Set(months.map((month) => heldBy.get(`${a.memberId}|${month}`)).filter(Boolean))].join(" and ");
    skipped.push({
      assignmentId: a.id,
      reason: left.length === 0
        ? `already charged for ${term.label} in ${rooms}`
        : `the set ${term.label} price can't be split, so charge ${left.map(monthLabel).join(", ")} for ${roomOf(a)} by hand`,
    });
  }

  return { charges, skipped, alreadyCharged };
}

/* ── Moves ─────────────────────────────────────────────────── */

/** What a stay charges: its own rent, or the room's monthly rent when it has none. */
export interface RentTerms {
  amount: number | null;
  period: RentPeriod;
  /** True when the amount is the room's monthly rent. */
  fromRoom: boolean;
}

export interface StayForMove {
  moveIn: string | null;
  moveOut: string | null;
  rentAmount: number | null;
  rentPeriod: RentPeriod | null;
  roomRent: number | null;
}

export function rentTerms(stay: Pick<StayForMove, "rentAmount" | "rentPeriod" | "roomRent">): RentTerms {
  const period: RentPeriod = stay.rentPeriod === "semester" ? "semester" : "monthly";
  if (stay.rentAmount != null) return { amount: Number(stay.rentAmount), period, fromRoom: false };
  return { amount: stay.roomRent != null ? Number(stay.roomRent) : null, period, fromRoom: true };
}

/** "$500 a month", "$2,400 a semester", "$500 a month, charged each semester", "no rent". */
export function describeRent(terms: RentTerms): string {
  if (terms.amount == null || !(terms.amount > 0)) return "no rent";
  const dollars = `$${terms.amount.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  if (terms.period === "monthly") return `${dollars} a month`;
  return terms.fromRoom ? `${dollars} a month, charged each semester` : `${dollars} a semester`;
}

/** Days from one date key to another. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A stay that ended this many days or fewer before a new one starts makes the new one a move. */
export const MOVE_WINDOW_DAYS = 31;

/**
 * The member's stay that a new stay starting `moveIn` moves them out of: the
 * latest one that ended before `moveIn`, at most a month before. Null when the
 * new stay isn't a move.
 */
export function stayMovedFrom<T extends StayForMove>(stays: T[], moveIn: string): T | null {
  let best: T | null = null;
  for (const stay of stays) {
    if (!stay.moveOut || stay.moveOut >= moveIn) continue;
    if (daysBetween(stay.moveOut, moveIn) > MOVE_WINDOW_DAYS) continue;
    if (!best || stay.moveOut > (best.moveOut as string)) best = stay;
  }
  return best;
}

export interface RentChange {
  from: RentTerms;
  to: RentTerms;
  /** "Rent goes from $500 a month to $650 a month." */
  message: string;
}

/** Whether two rents are the same amount, charged the same way. */
export function sameTerms(a: RentTerms, b: RentTerms): boolean {
  return a.amount === b.amount && a.period === b.period && a.fromRoom === b.fromRoom;
}

/** Whether an officer's confirmation is for exactly this change, old rent and new. */
export function confirmsChange(confirmed: { from: RentTerms; to: RentTerms } | null | undefined, change: RentChange): boolean {
  return Boolean(confirmed) && sameTerms(confirmed!.from, change.from) && sameTerms(confirmed!.to, change.to);
}

/** How a move changes what the member pays, or null when it stays the same. */
export function rentChangeForMove(
  previous: Pick<StayForMove, "rentAmount" | "rentPeriod" | "roomRent"> | null,
  next: Pick<StayForMove, "rentAmount" | "rentPeriod" | "roomRent">,
): RentChange | null {
  if (!previous) return null;
  const from = rentTerms(previous);
  const to = rentTerms(next);
  const owed = (t: RentTerms) => (t.amount != null && t.amount > 0 ? t.amount : 0);
  const same = (owed(from) === 0 && owed(to) === 0)
    || (from.period === to.period && owed(from) === owed(to) && (from.period === "monthly" || from.fromRoom === to.fromRoom));
  if (same) return null;
  return { from, to, message: `Rent goes from ${describeRent(from)} to ${describeRent(to)}.` };
}

/* ── Occupancy ─────────────────────────────────────────────── */

export interface RoomForOccupancy {
  id: string;
  room_number: string;
  capacity: number | null;
}

export interface AssignmentForOccupancy {
  id: string;
  room_id: string;
  member_id: string;
  move_in: string | null;
  move_out: string | null;
}

/** Living in the room on `today` (move-in on or before, move-out on or after). */
export function isActiveOn(a: Pick<AssignmentForOccupancy, "move_in" | "move_out">, today: string): boolean {
  if (a.move_in && a.move_in > today) return false;
  if (a.move_out && a.move_out < today) return false;
  return true;
}

export interface RoomOccupancy {
  roomId: string;
  roomNumber: string;
  capacity: number;
  assigned: number;
  vacancies: number;
  overCapacity: boolean;
  upcoming: number;
}

export interface OccupancySummary {
  rooms: RoomOccupancy[];
  capacity: number;
  assigned: number;
  vacancies: number;
  upcomingMoveIns: number;
  /** Active members with no current or upcoming room. */
  membersWithoutRoom: string[];
}

export function occupancySummary(
  rooms: RoomForOccupancy[],
  assignments: AssignmentForOccupancy[],
  memberIds: string[],
  today: string,
): OccupancySummary {
  const housed = new Set<string>();
  const perRoom: RoomOccupancy[] = rooms.map((room) => {
    const capacity = Math.max(0, Number(room.capacity ?? 1));
    const mine = assignments.filter((a) => a.room_id === room.id);
    const active = mine.filter((a) => isActiveOn(a, today));
    const upcoming = mine.filter((a) => a.move_in != null && a.move_in > today);
    for (const a of [...active, ...upcoming]) housed.add(a.member_id);
    return {
      roomId: room.id,
      roomNumber: room.room_number,
      capacity,
      assigned: active.length,
      vacancies: Math.max(0, capacity - active.length),
      overCapacity: active.length > capacity,
      upcoming: upcoming.length,
    };
  });
  return {
    rooms: perRoom,
    capacity: perRoom.reduce((s, r) => s + r.capacity, 0),
    assigned: perRoom.reduce((s, r) => s + r.assigned, 0),
    vacancies: perRoom.reduce((s, r) => s + r.vacancies, 0),
    upcomingMoveIns: perRoom.reduce((s, r) => s + r.upcoming, 0),
    membersWithoutRoom: memberIds.filter((id) => !housed.has(id)),
  };
}

/** Do two stays overlap (open ends count as forever)? */
export function staysOverlap(
  a: { move_in: string | null; move_out: string | null },
  b: { move_in: string | null; move_out: string | null },
): boolean {
  const aStart = a.move_in ?? "0000-01-01";
  const aEnd = a.move_out ?? "9999-12-31";
  const bStart = b.move_in ?? "0000-01-01";
  const bEnd = b.move_out ?? "9999-12-31";
  return aStart <= bEnd && bStart <= aEnd;
}

/* ── Maintenance ───────────────────────────────────────────── */

export const MAINTENANCE_STATUSES = ["open", "in_progress", "resolved"] as const;
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number] | "closed";

export const MAINTENANCE_STATUS_LABEL: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Done",
  closed: "Done",
};

/** open → in progress → done (stored as `resolved`); done can be reopened. */
export function canMoveMaintenance(from: string, to: string): boolean {
  if (from === to) return false;
  const allowed: Record<string, string[]> = {
    open: ["in_progress", "resolved"],
    in_progress: ["open", "resolved"],
    resolved: ["open"],
    closed: ["open"],
  };
  return (allowed[from] ?? []).includes(to);
}

const REPAIR_PHOTO_RE = /^([0-9a-f-]{36})\/maintenance\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

/**
 * The bucket path of a repair photo this chapter uploaded, or null. The path
 * is kept in maintenance_photos (migration 287), never as a link.
 */
export function repairPhotoPath(orgId: string, path: string | null | undefined): string | null {
  const m = path ? REPAIR_PHOTO_RE.exec(path) : null;
  return m && m[1] === orgId.toLowerCase() ? path! : null;
}

export function isSafePhotoUrl(v: string | null | undefined): boolean {
  if (!v) return true;
  return /^https:\/\/[^\s]{1,2000}$/.test(v.trim());
}
