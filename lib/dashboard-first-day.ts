import type { Permission } from "@/lib/permissions";
import { isCurrentHolder } from "@/lib/positions";
import { todayInZone, addDaysToKey } from "@/lib/datetime";

/** How long someone counts as new in a seat, counting the first day. */
export const NEW_IN_SEAT_DAYS = 30;

export interface Seat {
  key: string;
  title: string;
  /** The day they took the seat: starts_on, or the day the holder row was made. */
  since: string;
}

export interface FirstStep {
  id: string;
  text: string;
  href: string;
}

export interface FirstDayFacts {
  owers: number;
  outstanding: number;
  /** Requests this person could approve now. */
  reimbursementsToApprove: number;
  /** null when the budget read failed. */
  hasBudget: boolean | null;
  /** null when the events read failed. */
  upcomingEvents: number | null;
  draftEvents: number;
  heldForRisk: number;
  /** Open tasks assigned to this seat, so they follow whoever holds it. */
  seatTasks: number;
  activeRecruits: number;
}

/** The seat this person took most recently, if it was in their first 30 days. */
export function newSeat(seats: Seat[], timeZone: string, now: Date = new Date()): Seat | null {
  const cutoff = addDaysToKey(todayInZone(timeZone, now), -(NEW_IN_SEAT_DAYS - 1));
  const recent = seats.filter((seat) => seat.since.slice(0, 10) >= cutoff);
  recent.sort((a, b) => b.since.localeCompare(a.since));
  return recent[0] ?? null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

type Area = "money" | "events" | "risk" | "recruitment";

/** What a seat is mainly for, so a new vice president doesn't get the treasurer's list. */
const SEAT_FOCUS: Record<string, Area> = {
  treasurer: "money",
  social_chair: "events",
  risk_manager: "risk",
  recruitment_chair: "recruitment",
};
const DEFAULT_ORDER: Area[] = ["money", "risk", "events", "recruitment"];

/**
 * Three real things to do first in a new seat, from the chapter's own data.
 * The seat decides what comes first; permissions decide what can show at all.
 * A step shows only when the data gives a reason for it. No tour.
 */
export function firstSteps(seat: Seat, facts: FirstDayFacts, can: (permission: Permission) => boolean): FirstStep[] {
  const byArea: Record<Area, FirstStep[]> = { money: [], events: [], risk: [], recruitment: [] };

  if (can("manage_payments") && facts.owers > 0) {
    byArea.money.push({ id: "collect", text: `Collect ${money(facts.outstanding)} from ${plural(facts.owers, "member", "members")}`, href: "/payments" });
  }
  if ((can("manage_payments") || can("manage_budget")) && facts.reimbursementsToApprove > 0) {
    byArea.money.push({ id: "reimburse", text: `Approve ${plural(facts.reimbursementsToApprove, "reimbursement request", "reimbursement requests")}`, href: "/reimbursements" });
  }
  if (can("manage_budget") && facts.hasBudget === false) {
    byArea.money.push({ id: "budget", text: "Set up the chapter budget", href: "/finance?tab=budget" });
  }
  if (can("manage_incidents") && facts.heldForRisk > 0) {
    byArea.risk.push({ id: "risk", text: `Review ${plural(facts.heldForRisk, "event", "events")} held for risk approval`, href: "/events" });
  }
  if (can("manage_events")) {
    if (facts.draftEvents > 0) byArea.events.push({ id: "drafts", text: `Finish ${plural(facts.draftEvents, "draft event", "draft events")}`, href: "/events" });
    else if (facts.upcomingEvents === 0) byArea.events.push({ id: "plan", text: "Put the next event on the calendar", href: "/events/new" });
  }
  if ((can("manage_recruitment") || can("view_recruitment")) && facts.activeRecruits > 0) {
    byArea.recruitment.push({ id: "recruits", text: `Meet ${plural(facts.activeRecruits, "recruit", "recruits")} in the pipeline`, href: "/pnm" });
  }

  const focus = SEAT_FOCUS[seat.key];
  const order = focus ? [focus, ...DEFAULT_ORDER.filter((area) => area !== focus)] : DEFAULT_ORDER;
  const steps: FirstStep[] = [];
  if (facts.seatTasks > 0) {
    steps.push({ id: "seat-tasks", text: `Pick up ${plural(facts.seatTasks, "task", "tasks")} left for the ${seat.title}`, href: "/tasks" });
  }
  for (const area of order) steps.push(...byArea[area]);
  return steps.slice(0, 3);
}

interface ReadResult<T> {
  data: T | null;
  error: { message: string } | null;
  count?: number | null;
}
interface Query<T> extends PromiseLike<ReadResult<T>> {
  select: (columns: string, options?: { count?: "exact"; head?: boolean }) => Query<T>;
  eq: (column: string, value: unknown) => Query<T>;
  not: (column: string, op: string, value: string) => PromiseLike<ReadResult<T>>;
}
export interface FirstDayDb {
  from: (table: string) => unknown;
}

interface HolderRow {
  starts_on: string | null;
  ends_on: string | null;
  created_at: string | null;
  org_positions: { key?: string; title?: string } | Array<{ key?: string; title?: string }> | null;
}

/**
 * For an officer in their first 30 days in a seat: up to three real first
 * steps. A failed read just leaves the section out; it never stands in for
 * anything else on Home. The founder's owner seat is left out, because
 * Getting started already covers a new chapter.
 */
export async function loadFirstDay(
  supabase: FirstDayDb,
  input: {
    orgId: string;
    userId: string;
    timeZone: string;
    now: Date;
    can: (permission: Permission) => boolean;
    facts: Omit<FirstDayFacts, "seatTasks">;
  },
): Promise<{ seat: Seat; steps: FirstStep[] } | null> {
  const holders = await (supabase.from("org_position_holders") as Query<HolderRow[]>)
    .select("starts_on, ends_on, created_at, org_positions(key, title)")
    .eq("org_id", input.orgId)
    .eq("user_id", input.userId);
  if (holders.error) {
    console.error("[home] could not read seats", holders.error.message);
    return null;
  }
  const today = todayInZone(input.timeZone, input.now);
  const seats: Seat[] = (holders.data ?? []).flatMap((row) => {
    if (!isCurrentHolder({ user_id: input.userId, starts_on: row.starts_on, ends_on: row.ends_on }, today)) return [];
    const position = Array.isArray(row.org_positions) ? row.org_positions[0] : row.org_positions;
    const since = String(row.starts_on ?? row.created_at ?? "");
    if (!position?.key || !position.title || !since || position.key === "owner") return [];
    return [{ key: position.key, title: position.title, since }];
  });
  const seat = newSeat(seats, input.timeZone, input.now);
  if (!seat) return null;

  const tasks = await (supabase.from("tasks") as Query<unknown[]>)
    .select("id", { count: "exact", head: true })
    .eq("org_id", input.orgId)
    .eq("assigned_position", seat.key)
    .not("status", "in", "(done,cancelled)");
  if (tasks.error) console.error("[home] could not count the seat's tasks", tasks.error.message);

  const steps = firstSteps(seat, { ...input.facts, seatTasks: tasks.error ? 0 : tasks.count ?? 0 }, input.can);
  return steps.length > 0 ? { seat, steps } : null;
}
