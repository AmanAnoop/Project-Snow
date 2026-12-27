/**
 * One to-do list for a member, drawn from every module. Home shows it to
 * members and officers alike.
 *
 * `buildMemberTodos` is pure (unit-tested); `getMemberTodos` loads the inputs.
 * Each source is optional: a module that fails to load is skipped, never
 * fatal for Home.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { computeLedger, type LedgerCharge } from "@/lib/finance-ledger";
import { DEFAULT_TIME_ZONE, addDaysToKey, dateKeyInZone, isPastDateKey, todayInZone } from "@/lib/datetime";
import { TREASURER_APPROVAL_ROLES, stepsAvailableTo, type RoutableReimbursement } from "@/lib/reimbursement-routing";
import { canUpdateMaintenance } from "@/lib/housing-access";

export type TodoKind = "dues" | "task" | "form" | "rsvp" | "nme" | "study_hours" | "obligation" | "approval" | "maintenance";
export type TodoUrgency = "overdue" | "soon" | "normal";

export interface Todo {
  id: string;
  kind: TodoKind;
  title: string;
  detail?: string;
  href: string;
  /** Calendar day (YYYY-MM-DD) in the chapter's zone, or an ISO time for events. */
  due?: string | null;
  urgency: TodoUrgency;
}

export interface TodoInputs {
  dues?: { outstanding: number; overdueAmount: number; nextDueDate: string | null } | null;
  tasks?: Array<{ id: string; title: string; due_date?: string | null; status?: string | null }>;
  formsLeft?: number;
  rsvps?: Array<{ id: string; title: string; starts_at: string }>;
  /** Open standards obligations (fines are already in dues). */
  obligations?: Array<{ id: string; description: string; due_date: string | null }>;
  /** Forms tied to events the member is going to, not yet signed. */
  eventForms?: Array<{ id: string; title: string; eventStartsAt: string }>;
  nme?: { done: number; total: number } | null;
  studyHours?: { logged: number; goal: number; periodLabel: string } | null;
  /** Reimbursements this officer can approve now; `submittedAt` is ISO. */
  reimbursementApprovals?: Array<{ id: string; amount: number; submittedAt: string }>;
  /** The member's own reimbursements sent back for more information. */
  reimbursementsNeedingInfo?: number;
  /** Open maintenance requests, for officers who handle them. */
  maintenance?: { open: number; urgent: number } | null;
}

const URGENCY_ORDER: Record<TodoUrgency, number> = { overdue: 0, soon: 1, normal: 2 };
const SOON_DAYS = 3;

function urgencyForDay(dayKey: string | null | undefined, timeZone: string, now: Date): TodoUrgency {
  if (!dayKey) return "normal";
  const key = dayKey.slice(0, 10);
  if (isPastDateKey(key, timeZone, now)) return "overdue";
  const soonLimit = addDaysToKey(todayInZone(timeZone, now), SOON_DAYS);
  return key <= soonLimit ? "soon" : "normal";
}

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

export function buildMemberTodos(
  input: TodoInputs,
  opts: { timeZone?: string; now?: Date } = {},
): Todo[] {
  const timeZone = opts.timeZone ?? DEFAULT_TIME_ZONE;
  const now = opts.now ?? new Date();
  const todos: Todo[] = [];

  if (input.dues && input.dues.outstanding > 0) {
    const overdue = input.dues.overdueAmount > 0;
    todos.push({
      id: "dues",
      kind: "dues",
      title: overdue ? `Pay ${money(input.dues.overdueAmount)} overdue dues` : `Pay ${money(input.dues.outstanding)} in dues`,
      detail: overdue && input.dues.outstanding > input.dues.overdueAmount
        ? `${money(input.dues.outstanding)} owed in total`
        : undefined,
      href: "/payments",
      due: input.dues.nextDueDate,
      urgency: overdue ? "overdue" : urgencyForDay(input.dues.nextDueDate, timeZone, now),
    });
  }

  for (const t of input.tasks ?? []) {
    if (t.status === "done" || t.status === "cancelled") continue;
    todos.push({
      id: `task:${t.id}`,
      kind: "task",
      title: t.title,
      href: "/tasks",
      due: t.due_date ?? null,
      urgency: urgencyForDay(t.due_date, timeZone, now),
    });
  }

  if ((input.formsLeft ?? 0) > 0) {
    const n = input.formsLeft!;
    todos.push({
      id: "forms",
      kind: "form",
      title: n === 1 ? "Sign 1 required form" : `Sign ${n} required forms`,
      href: "/forms",
      urgency: "normal",
    });
  }

  for (const e of input.rsvps ?? []) {
    const dayKey = dateKeyInZone(e.starts_at, timeZone);
    todos.push({
      id: `rsvp:${e.id}`,
      kind: "rsvp",
      title: `RSVP to ${e.title}`,
      href: `/events/${e.id}`,
      due: e.starts_at,
      urgency: urgencyForDay(dayKey, timeZone, now) === "normal" ? "normal" : "soon",
    });
  }

  for (const f of input.eventForms ?? []) {
    const dayKey = addDaysToKey(dateKeyInZone(f.eventStartsAt, timeZone), -1);
    todos.push({
      id: `event_form:${f.id}`,
      kind: "form",
      title: `Sign: ${f.title}`,
      href: `/forms/${f.id}/fill`,
      due: dayKey,
      urgency: urgencyForDay(dayKey, timeZone, now),
    });
  }

  for (const o of input.obligations ?? []) {
    todos.push({
      id: `obligation:${o.id}`,
      kind: "obligation",
      title: o.description,
      href: "/standards/mine",
      due: o.due_date,
      urgency: urgencyForDay(o.due_date, timeZone, now),
    });
  }

  if (input.nme && input.nme.total > input.nme.done) {
    const left = input.nme.total - input.nme.done;
    todos.push({
      id: "nme",
      kind: "nme",
      title: left === 1 ? "Finish 1 required NME module" : `Finish ${left} required NME modules`,
      detail: `${input.nme.done} of ${input.nme.total} done`,
      href: "/nme",
      urgency: "normal",
    });
  }

  if (input.studyHours && input.studyHours.goal > 0 && input.studyHours.logged < input.studyHours.goal) {
    const short = Math.round((input.studyHours.goal - input.studyHours.logged) * 10) / 10;
    todos.push({
      id: "study_hours",
      kind: "study_hours",
      title: `Log ${short} more study ${short === 1 ? "hour" : "hours"}`,
      detail: `${input.studyHours.logged} of ${input.studyHours.goal} ${input.studyHours.periodLabel}`,
      href: "/study-hours",
      urgency: "normal",
    });
  }

  const approvals = input.reimbursementApprovals ?? [];
  if (approvals.length > 0) {
    const n = approvals.length;
    const total = approvals.reduce((sum, r) => sum + r.amount, 0);
    const oldest = approvals.reduce((min, r) => (r.submittedAt < min ? r.submittedAt : min), approvals[0].submittedAt);
    const waitingDays = Math.floor((now.getTime() - new Date(oldest).getTime()) / 86_400_000);
    todos.push({
      id: "reimbursement_approvals",
      kind: "approval",
      title: n === 1 ? "Approve 1 reimbursement" : `Approve ${n} reimbursements`,
      detail: `${money(total)} in total${waitingDays >= 1 ? ` · oldest waiting ${waitingDays} ${waitingDays === 1 ? "day" : "days"}` : ""}`,
      href: "/reimbursements",
      urgency: waitingDays >= 7 ? "overdue" : waitingDays >= 3 ? "soon" : "normal",
    });
  }

  if ((input.reimbursementsNeedingInfo ?? 0) > 0) {
    const n = input.reimbursementsNeedingInfo!;
    todos.push({
      id: "reimbursement_needs_info",
      kind: "approval",
      title: n === 1 ? "Add info to your reimbursement request" : `Add info to ${n} reimbursement requests`,
      detail: "An officer sent it back",
      href: "/reimbursements",
      urgency: "soon",
    });
  }

  if (input.maintenance && input.maintenance.open > 0) {
    const { open, urgent } = input.maintenance;
    todos.push({
      id: "maintenance",
      kind: "maintenance",
      title: open === 1 ? "1 open maintenance request" : `${open} open maintenance requests`,
      detail: urgent > 0 ? `${urgent} urgent` : undefined,
      href: "/housing",
      urgency: urgent > 0 ? "soon" : "normal",
    });
  }

  return todos.sort((a, b) => {
    const u = URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency];
    if (u !== 0) return u;
    const ad = a.due ?? "9999";
    const bd = b.due ?? "9999";
    return ad < bd ? -1 : ad > bd ? 1 : 0;
  });
}

/** What my_todos() answers with. */
interface MyTodosRow {
  tasks: Array<{ id: string; title: string; due_date: string | null; status: string }>;
  forms_left: number | null;
  nme: { done: number; total: number } | null;
  rsvps: Array<{ id: string; title: string; starts_at: string }>;
  event_forms: Array<{ id: string; title: string; starts_at: string }>;
  obligations: Array<{ id: string; description: string; due_date: string | null }>;
  study: { goal: number; logged: number } | null;
}

export async function getMemberTodos(
  supabase: SupabaseClient,
  params: { orgId: string; memberId: string | null; userId: string; role?: string | null; timeZone?: string; now?: Date },
): Promise<Todo[]> {
  const { orgId, memberId, userId } = params;
  const role = params.role ?? "";
  const timeZone = params.timeZone ?? DEFAULT_TIME_ZONE;
  const now = params.now ?? new Date();
  const today = todayInZone(timeZone, now);
  const input: TodoInputs = {};

  const safe = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch {
      return undefined;
    }
  };

  await Promise.all([
    // Dues: the shared ledger view, falling back to computing from charges.
    memberId &&
      safe(async () => {
        const { data, error } = await supabase
          .from("member_balances")
          .select("outstanding, overdue_amount, next_due_date")
          .eq("org_id", orgId)
          .eq("member_id", memberId)
          .maybeSingle();
        if (!error) {
          input.dues = data
            ? {
                outstanding: Number(data.outstanding ?? 0),
                overdueAmount: Number(data.overdue_amount ?? 0),
                nextDueDate: data.next_due_date ? String(data.next_due_date) : null,
              }
            : null;
          return;
        }
        const { data: charges } = await supabase
          .from("payments")
          .select("id, member_id, amount, paid_amount, status, due_date, created_at")
          .eq("org_id", orgId)
          .eq("member_id", memberId);
        const m = computeLedger((charges ?? []) as LedgerCharge[], { timeZone, now }).members[0];
        input.dues = m ? { outstanding: m.outstanding, overdueAmount: m.overdueAmount, nextDueDate: m.nextDueDate } : null;
      }),

    // Tasks, forms, RSVPs, event and trip forms, obligations, new member
    // modules and study hours, in one read (my_todos, migration 338).
    safe(async () => {
      const { data, error } = await supabase.rpc("my_todos", { p_org_id: orgId, p_member_id: memberId, p_today: today });
      if (error) {
        console.error("[todos] could not read a member's to-dos", error.message);
        return;
      }
      const mine = data as MyTodosRow;
      input.tasks = mine.tasks;
      input.formsLeft = mine.forms_left ?? 0;
      input.nme = mine.nme;
      input.rsvps = mine.rsvps;
      input.eventForms = mine.event_forms.map((f) => ({ id: f.id, title: f.title, eventStartsAt: f.starts_at }));
      input.obligations = mine.obligations;
      input.studyHours = mine.study ? { logged: Math.round(mine.study.logged * 10) / 10, goal: mine.study.goal, periodLabel: "hours this week" } : null;
    }),

    // Reimbursements: ones this officer can approve now, and the member's own
    // requests sent back for more information.
    safe(async () => {
      const canApprove = (TREASURER_APPROVAL_ROLES as readonly string[]).includes(role);
      const [pending, mine] = await Promise.all([
        canApprove
          ? supabase
              .from("reimbursements")
              .select("id, amount, status, submitted_by, receipt_url, approval_threshold, treasurer_approved_at, treasurer_approved_by, president_approved_at, president_approved_by, created_at")
              .eq("org_id", orgId)
              .eq("status", "submitted")
          : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
        supabase
          .from("reimbursements")
          .select("id", { count: "exact", head: true })
          .eq("org_id", orgId)
          .eq("submitted_by", userId)
          .eq("status", "needs_info"),
      ]);
      input.reimbursementApprovals = ((pending.data ?? []) as Array<RoutableReimbursement & { id: string; created_at: string }>)
        .filter((r) => stepsAvailableTo(r, { userId, role }).length > 0)
        .map((r) => ({ id: String(r.id), amount: Number(r.amount ?? 0), submittedAt: String(r.created_at) }));
      input.reimbursementsNeedingInfo = (mine as { count?: number | null }).count ?? 0;
    }),

    // Maintenance: open requests, for the officers who handle them.
    canUpdateMaintenance(role) &&
      safe(async () => {
        const { data } = await supabase
          .from("maintenance_requests")
          .select("priority")
          .eq("org_id", orgId)
          .in("status", ["open", "in_progress"]);
        const rows = data ?? [];
        input.maintenance = { open: rows.length, urgent: rows.filter((r) => r.priority === "urgent").length };
      }),
  ]);

  return buildMemberTodos(input, { timeZone, now });
}
