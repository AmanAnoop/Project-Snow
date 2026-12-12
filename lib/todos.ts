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

export type TodoKind = "dues" | "task" | "form" | "rsvp" | "nme" | "study_hours" | "obligation";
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

  return todos.sort((a, b) => {
    const u = URGENCY_ORDER[a.urgency] - URGENCY_ORDER[b.urgency];
    if (u !== 0) return u;
    const ad = a.due ?? "9999";
    const bd = b.due ?? "9999";
    return ad < bd ? -1 : ad > bd ? 1 : 0;
  });
}

/** Monday of the week containing `dayKey` (calendar math on date keys). */
function weekStartKey(dayKey: string): string {
  const d = new Date(`${dayKey}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return addDaysToKey(dayKey, -dow);
}

export async function getMemberTodos(
  supabase: SupabaseClient,
  params: { orgId: string; memberId: string | null; userId: string; timeZone?: string; now?: Date },
): Promise<Todo[]> {
  const { orgId, memberId, userId } = params;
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

    // Tasks assigned directly or through task_assignees.
    safe(async () => {
      const [direct, viaAssignees] = await Promise.all([
        supabase
          .from("tasks")
          .select("id, title, due_date, status")
          .eq("org_id", orgId)
          .eq("assigned_to", userId)
          .not("status", "in", "(done,cancelled)"),
        supabase.from("task_assignees").select("task_id").eq("user_id", userId),
      ]);
      const rows = new Map<string, { id: string; title: string; due_date: string | null; status: string }>();
      for (const t of direct.data ?? []) rows.set(String(t.id), t as never);
      const extraIds = (viaAssignees.data ?? []).map((r) => String(r.task_id)).filter((id) => !rows.has(id));
      if (extraIds.length > 0) {
        const { data } = await supabase
          .from("tasks")
          .select("id, title, due_date, status")
          .eq("org_id", orgId)
          .in("id", extraIds)
          .not("status", "in", "(done,cancelled)");
        for (const t of data ?? []) rows.set(String(t.id), t as never);
      }
      input.tasks = [...rows.values()];
    }),

    // Forms, NME status: from the member's roster row.
    memberId &&
      safe(async () => {
        const { data } = await supabase
          .from("member_profiles")
          .select("forms_required, forms_completed, membership_status")
          .eq("id", memberId)
          .maybeSingle();
        if (!data) return;
        input.formsLeft = Math.max(0, Number(data.forms_required ?? 0) - Number(data.forms_completed ?? 0));
        if (data.membership_status === "new_member") {
          const [{ data: mods }, { data: done }] = await Promise.all([
            supabase.from("nme_modules").select("id").eq("org_id", orgId).eq("is_required", true),
            supabase.from("nme_progress").select("module_id").eq("member_id", memberId).eq("completed", true),
          ]);
          const required = new Set((mods ?? []).map((m) => String(m.id)));
          const finished = (done ?? []).filter((d) => required.has(String(d.module_id))).length;
          input.nme = { done: finished, total: required.size };
        }
      }),

    // RSVPs: events in the next 14 days with RSVP on and no answer yet.
    memberId &&
      safe(async () => {
        const until = new Date(now.getTime() + 14 * 86_400_000).toISOString();
        const { data: events } = await supabase
          .from("events")
          .select("id, title, starts_at, status, rsvp_enabled")
          .eq("org_id", orgId)
          .gte("starts_at", now.toISOString())
          .lte("starts_at", until)
          .order("starts_at");
        const open = (events ?? []).filter(
          (e) => e.rsvp_enabled !== false && e.status !== "draft" && e.status !== "cancelled",
        );
        if (open.length === 0) return;
        const { data: answered } = await supabase
          .from("event_rsvps")
          .select("event_id")
          .eq("member_id", memberId)
          .in("event_id", open.map((e) => e.id));
        const done = new Set((answered ?? []).map((r) => String(r.event_id)));
        input.rsvps = open
          .filter((e) => !done.has(String(e.id)))
          .slice(0, 5)
          .map((e) => ({ id: String(e.id), title: String(e.title), starts_at: String(e.starts_at) }));
      }),

    // Event forms (waiver, guest list) for upcoming events the member is going to.
    memberId &&
      safe(async () => {
        const { data: going } = await supabase
          .from("event_rsvps")
          .select("event_id, events!inner(id, starts_at)")
          .eq("member_id", memberId)
          .eq("status", "going")
          .gte("events.starts_at", now.toISOString());
        const starts = new Map<string, string>();
        for (const r of (going ?? []) as Array<{ event_id: string; events: { starts_at: string } | { starts_at: string }[] }>) {
          const ev = Array.isArray(r.events) ? r.events[0] : r.events;
          if (ev) starts.set(String(r.event_id), String(ev.starts_at));
        }
        if (starts.size === 0) return;
        const { data: forms } = await supabase
          .from("forms")
          .select("id, title, event_id")
          .in("event_id", [...starts.keys()]);
        if (!forms?.length) return;
        const { data: done } = await supabase
          .from("form_responses")
          .select("form_id")
          .eq("member_id", memberId)
          .in("form_id", forms.map((f) => f.id));
        const signed = new Set((done ?? []).map((d) => String(d.form_id)));
        input.eventForms = [
          ...(input.eventForms ?? []),
          ...forms
            .filter((f) => !signed.has(String(f.id)))
            .map((f) => ({ id: String(f.id), title: String(f.title), eventStartsAt: starts.get(String(f.event_id))! })),
        ];
      }),

    // Standards obligations (not fines: those are charges, counted under dues).
    memberId &&
      safe(async () => {
        const { data } = await supabase
          .from("sanction_obligations")
          .select("id, description, due_date, kind")
          .eq("member_id", memberId)
          .eq("status", "open")
          .neq("kind", "fine");
        input.obligations = (data ?? []).map((o) => ({ id: String(o.id), description: String(o.description), due_date: (o.due_date as string | null) ?? null }));
      }),

    // Trip waivers for trips the member is going on (shown like event forms).
    memberId &&
      safe(async () => {
        const { data: going } = await supabase
          .from("greek_trip_rsvps")
          .select("trip_id, greek_travel_trips!inner(id, name, start_date, waiver_form_id, org_id)")
          .eq("member_id", memberId)
          .eq("status", "attending")
          .eq("greek_travel_trips.org_id", orgId)
          .gte("greek_travel_trips.start_date", today)
          .not("greek_travel_trips.waiver_form_id", "is", null);
        const trips = (going ?? [])
          .map((r) => (Array.isArray(r.greek_travel_trips) ? r.greek_travel_trips[0] : r.greek_travel_trips))
          .filter(Boolean) as Array<{ id: string; name: string; start_date: string; waiver_form_id: string }>;
        if (!trips.length) return;
        const { data: signed } = await supabase
          .from("form_responses")
          .select("form_id")
          .eq("member_id", memberId)
          .in("form_id", trips.map((t) => t.waiver_form_id));
        const done = new Set((signed ?? []).map((s) => String(s.form_id)));
        input.eventForms = [
          ...(input.eventForms ?? []),
          ...trips
            .filter((t) => !done.has(t.waiver_form_id))
            .map((t) => ({ id: t.waiver_form_id, title: `Trip waiver — ${t.name}`, eventStartsAt: `${t.start_date}T12:00:00Z` })),
        ];
      }),

    // Study hours: only when the chapter set a weekly goal
    // (organizations.settings.study_hours_weekly_goal).
    memberId &&
      safe(async () => {
        const { data: org } = await supabase.from("organizations").select("settings").eq("id", orgId).maybeSingle();
        const chapterGoal = Number((org?.settings as Record<string, unknown> | null)?.study_hours_weekly_goal ?? 0);
        // A personal goal (e.g. academic probation) takes precedence.
        const { data: ov } = await supabase
          .from("study_hours_goal_overrides")
          .select("weekly_goal")
          .eq("org_id", orgId)
          .eq("member_id", memberId)
          .maybeSingle();
        const goal = Number(ov?.weekly_goal ?? 0) > 0 ? Number(ov!.weekly_goal) : chapterGoal;
        if (!(goal > 0)) return;
        const start = weekStartKey(today);
        const { data: rows } = await supabase
          .from("study_hours")
          .select("hours")
          .eq("member_id", memberId)
          .gte("session_date", start)
          .lte("session_date", today);
        const logged = Math.round((rows ?? []).reduce((s, r) => s + Number(r.hours ?? 0), 0) * 10) / 10;
        input.studyHours = { logged, goal, periodLabel: "hours this week" };
      }),
  ]);

  return buildMemberTodos(input, { timeZone, now });
}
