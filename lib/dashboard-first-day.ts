import type { Permission } from "@/lib/permissions";
import { todayInZone, addDaysToKey } from "@/lib/datetime";

/** How long someone counts as new in a seat. */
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
  pendingReimbursements: number;
  budgetTotal: number;
  upcomingEvents: number;
  draftEvents: number;
  heldForRisk: number;
  /** Open tasks assigned to this seat, so they follow whoever holds it. */
  seatTasks: number;
  activeRecruits: number;
}

/** The seat this person took most recently, if it was within the last 30 days. */
export function newSeat(seats: Seat[], timeZone: string, now: Date = new Date()): Seat | null {
  const cutoff = addDaysToKey(todayInZone(timeZone, now), -NEW_IN_SEAT_DAYS);
  const recent = seats.filter((seat) => seat.since.slice(0, 10) >= cutoff);
  recent.sort((a, b) => b.since.localeCompare(a.since));
  return recent[0] ?? null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/**
 * Three real things to do first in a new seat, from the chapter's own data.
 * A step shows only when the data gives a reason for it, and only for what the
 * person's permissions let them do. No tour, no made-up chores.
 */
export function firstSteps(seat: Seat, facts: FirstDayFacts, can: (permission: Permission) => boolean): FirstStep[] {
  const steps: FirstStep[] = [];
  const add = (step: FirstStep) => steps.push(step);

  if (facts.seatTasks > 0) {
    add({ id: "seat-tasks", text: `Pick up ${plural(facts.seatTasks, "task", "tasks")} left for the ${seat.title}`, href: "/tasks" });
  }
  if (can("manage_payments")) {
    if (facts.owers > 0) add({ id: "collect", text: `Collect ${money(facts.outstanding)} from ${plural(facts.owers, "member", "members")}`, href: "/payments" });
    if (facts.pendingReimbursements > 0) {
      add({ id: "reimburse", text: `Review ${plural(facts.pendingReimbursements, "reimbursement request", "reimbursement requests")}`, href: "/reimbursements" });
    }
  }
  if (can("manage_budget") && facts.budgetTotal === 0) {
    add({ id: "budget", text: "Set this term's budget", href: "/finance" });
  }
  if (can("manage_incidents") && facts.heldForRisk > 0) {
    add({ id: "risk", text: `Review ${plural(facts.heldForRisk, "event", "events")} held for risk approval`, href: "/events" });
  }
  if (can("manage_events")) {
    if (facts.draftEvents > 0) add({ id: "drafts", text: `Finish ${plural(facts.draftEvents, "draft event", "draft events")}`, href: "/events" });
    else if (facts.upcomingEvents === 0) add({ id: "plan", text: "Put the next event on the calendar", href: "/events/new" });
  }
  if ((can("manage_recruitment") || can("view_recruitment")) && facts.activeRecruits > 0) {
    add({ id: "recruits", text: `Meet ${plural(facts.activeRecruits, "recruit", "recruits")} in the pipeline`, href: "/pnm" });
  }
  return steps.slice(0, 3);
}
