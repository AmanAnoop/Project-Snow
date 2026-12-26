import type { Permission } from "@/lib/permissions";
import { addDaysToKey, todayInZone } from "@/lib/datetime";
import { stepsAvailableTo, type ApprovalStep, type RoutableReimbursement } from "@/lib/reimbursement-routing";

/** The most cards Home shows. The rest wait on their own pages. */
export const NEEDS_YOU_LIMIT = 5;

export type NeedsYouCard =
  | {
      kind: "approve_reimbursement";
      id: string;
      reimbursementId: string;
      step: ApprovalStep;
      who: string;
      amount: number;
      what: string;
      waitingDays: number;
    }
  | { kind: "remind_overdue"; id: string; people: number; amount: number }
  | { kind: "assign_task"; id: string; taskId: string; title: string; dueDate: string | null; overdue: boolean }
  | { kind: "risk_hold"; id: string; eventId: string; title: string; startsAt: string }
  | { kind: "finish_draft"; id: string; eventId: string; title: string; startsAt: string }
  | { kind: "forms"; id: string; people: number };

export interface NeedsYouFacts {
  now: Date;
  /** The chapter's zone: task due dates are calendar days there. */
  timeZone: string;
  actor: { userId: string; role: string };
  reimbursements: Array<RoutableReimbursement & { id: string; submitted_by_name?: string | null; description?: string | null; created_at?: string | null }>;
  /** Only when the person can read every charge. */
  dues: { overduePeople: number; overdueAmount: number } | null;
  tasks: Array<{ id: string; title: string; due_date: string | null; assignee_name: string | null; assigned_to: string | null }>;
  /** Coming events that are held for risk approval or still drafts. */
  heldEvents: Array<{ id: string; title: string; starts_at: string; status: string | null; awaiting_risk_approval: boolean | null }>;
  formsIncomplete: number;
}

const DAY = 24 * 60 * 60 * 1000;

function daysBetween(fromIso: string | null | undefined, to: Date) {
  if (!fromIso) return 0;
  return Math.max(0, Math.floor((to.getTime() - new Date(fromIso).getTime()) / DAY));
}

/**
 * What needs this officer, most urgent first, at most five. Each kind of card
 * comes only from the permission that lets them finish it, so a treasurer, a
 * social chair and a risk manager each get their own home. The routes behind
 * each card still check who may act.
 */
export function planNeedsYou(facts: NeedsYouFacts, can: (permission: Permission) => boolean): NeedsYouCard[] {
  const scored: Array<{ card: NeedsYouCard; score: number }> = [];
  const now = facts.now;

  if (can("manage_payments") || can("manage_budget")) {
    for (const r of facts.reimbursements) {
      const step = stepsAvailableTo(r, facts.actor)[0];
      if (!step) continue;
      const waitingDays = daysBetween(r.created_at, now);
      scored.push({
        score: 60 + Math.min(waitingDays, 14) * 2,
        card: {
          kind: "approve_reimbursement",
          id: `reimbursement-${r.id}-${step}`,
          reimbursementId: r.id,
          step,
          who: r.submitted_by_name?.trim() || "A member",
          amount: Number(r.amount) || 0,
          what: r.description?.trim() || "a purchase",
          waitingDays,
        },
      });
    }
  }

  if (can("manage_payments") && facts.dues && facts.dues.overduePeople > 0) {
    scored.push({
      score: 70,
      card: { kind: "remind_overdue", id: "remind-overdue", people: facts.dues.overduePeople, amount: facts.dues.overdueAmount },
    });
  }

  // Who signs depends on the event's risk tier and seat, which the event page
  // checks. Home only says the event is held and links to it.
  if (can("manage_incidents")) {
    for (const e of facts.heldEvents) {
      if (!e.awaiting_risk_approval) continue;
      const days = (new Date(e.starts_at).getTime() - now.getTime()) / DAY;
      scored.push({ score: 90 - Math.min(Math.max(days, 0), 30), card: { kind: "risk_hold", id: `risk-${e.id}`, eventId: e.id, title: e.title, startsAt: e.starts_at } });
    }
  }

  if (can("manage_events")) {
    for (const e of facts.heldEvents) {
      if (e.awaiting_risk_approval || e.status !== "draft") continue;
      const days = (new Date(e.starts_at).getTime() - now.getTime()) / DAY;
      if (days > 14) continue;
      scored.push({ score: 75 - Math.max(days, 0), card: { kind: "finish_draft", id: `draft-${e.id}`, eventId: e.id, title: e.title, startsAt: e.starts_at } });
    }
  }

  if (can("manage_tasks")) {
    // Due dates are calendar days, so compare days in the chapter's zone.
    const today = todayInZone(facts.timeZone, now);
    const weekOut = addDaysToKey(today, 7);
    for (const t of facts.tasks) {
      if (t.assigned_to || t.assignee_name) continue;
      const due = t.due_date ? t.due_date.slice(0, 10) : null;
      const overdue = Boolean(due && due < today);
      const soon = Boolean(due && due <= weekOut);
      if (!overdue && !soon) continue;
      scored.push({ score: overdue ? 80 : 55, card: { kind: "assign_task", id: `task-${t.id}`, taskId: t.id, title: t.title, dueDate: t.due_date, overdue } });
    }
  }

  if (can("manage_forms") && facts.formsIncomplete > 0) {
    scored.push({ score: 40, card: { kind: "forms", id: "forms", people: facts.formsIncomplete } });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, NEEDS_YOU_LIMIT)
    .map((entry) => entry.card);
}

interface Db {
  from: (table: string) => unknown;
}

type Query = {
  select: (columns: string) => Query;
  eq: (column: string, value: unknown) => Query;
  gte: (column: string, value: unknown) => Query;
  or: (filter: string) => Query;
  order: (column: string, options?: { ascending?: boolean }) => Query;
  limit: (count: number) => Promise<{ data: unknown[] | null; error: { message: string } | null }>;
};

/**
 * Reads what the cards need beyond the dashboard's own data. Each read goes
 * through the person's own database access. `failed` says a read failed, so
 * Home can fall back to its general list instead of saying nothing is waiting.
 */
export async function loadNeedsYouExtras(
  supabase: Db,
  orgId: string,
  now: Date,
  can: (permission: Permission) => boolean,
): Promise<Pick<NeedsYouFacts, "reimbursements" | "heldEvents"> & { failed: boolean }> {
  const from = (table: string) => supabase.from(table) as Query;
  const wantsMoney = can("manage_payments") || can("manage_budget");
  const wantsEvents = can("manage_incidents") || can("manage_events");

  const [reimbursements, heldEvents] = await Promise.all([
    wantsMoney
      ? from("reimbursements")
          .select("id, amount, status, submitted_by, submitted_by_name, description, receipt_url, approval_threshold, treasurer_approved_at, treasurer_approved_by, president_approved_at, president_approved_by, created_at")
          .eq("org_id", orgId)
          .eq("status", "submitted")
          .order("created_at", { ascending: true })
          .limit(25)
      : Promise.resolve({ data: [], error: null }),
    wantsEvents
      ? from("events")
          .select("id, title, starts_at, status, awaiting_risk_approval")
          .eq("org_id", orgId)
          .gte("starts_at", now.toISOString())
          .or("awaiting_risk_approval.eq.true,status.eq.draft")
          .order("starts_at", { ascending: true })
          .limit(25)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (reimbursements.error) console.error("[home] could not read reimbursements to approve", reimbursements.error.message);
  if (heldEvents.error) console.error("[home] could not read held events", heldEvents.error.message);

  return {
    // A read that failed must not look like "nothing needs you".
    failed: Boolean(reimbursements.error || heldEvents.error),
    reimbursements: (reimbursements.error ? [] : reimbursements.data ?? []) as NeedsYouFacts["reimbursements"],
    heldEvents: (heldEvents.error ? [] : heldEvents.data ?? []) as NeedsYouFacts["heldEvents"],
  };
}
