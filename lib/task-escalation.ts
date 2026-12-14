/**
 * Overdue task nudges: which open tasks are overdue and who hears about it.
 *
 * Pure: the cron (`app/api/cron/task-nudges`) loads tasks and people, this
 * decides. Due dates are date-only, so "overdue" means the due day is over
 * in the chapter's time zone.
 *
 * Cadence, so a late task is not a daily nag:
 *  - assignee: 1, 3 and 7 days overdue, then every 7 days;
 *  - president (or owner when there is no president): from 3 days overdue,
 *    on day 3 and then every 7 days (10, 17, …).
 */

import { daysBetweenKeys, todayInZone } from "@/lib/datetime";

export const ESCALATE_AFTER_DAYS = 3;

export interface NudgeTask {
  id: string;
  org_id: string;
  title: string;
  status: string;
  due_date: string | null;
  assigned_to: string | null;
  /** Extra assignees (task_assignees.user_id). */
  assignee_user_ids?: string[];
  assigned_position?: string | null;
}

export interface NudgeOrg {
  timeZone: string;
  /** Presidents first; owners used only when there is no president. */
  presidentIds: string[];
  ownerIds: string[];
}

export type NudgeKind = "overdue" | "escalation";

export interface Nudge {
  taskId: string;
  orgId: string;
  userId: string;
  kind: NudgeKind;
  daysOverdue: number;
  title: string;
  body: string;
}

const OPEN = new Set(["todo", "in_progress"]);

/** Whole days a task is past due on `today` (0 or less = not overdue). */
export function daysOverdue(dueDate: string | null | undefined, today: string): number {
  if (!dueDate) return 0;
  return daysBetweenKeys(String(dueDate).slice(0, 10), today);
}

export function isOverdue(task: Pick<NudgeTask, "status" | "due_date">, today: string): boolean {
  return OPEN.has(task.status) && daysOverdue(task.due_date, today) > 0;
}

function onCadence(days: number, firstDays: number[]): boolean {
  if (firstDays.includes(days)) return true;
  const last = firstDays[firstDays.length - 1];
  return days > last && (days - last) % 7 === 0;
}

export function shouldNudgeAssignee(days: number): boolean {
  return days > 0 && onCadence(days, [1, 3, 7]);
}

export function shouldEscalate(days: number): boolean {
  return days >= ESCALATE_AFTER_DAYS && onCadence(days, [ESCALATE_AFTER_DAYS]);
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Decide every nudge for one org's tasks on `now`. */
export function planTaskNudges(tasks: NudgeTask[], org: NudgeOrg, now: Date = new Date()): Nudge[] {
  const today = todayInZone(org.timeZone, now);
  const leaders = org.presidentIds.length > 0 ? org.presidentIds : org.ownerIds;
  const out: Nudge[] = [];

  for (const task of tasks) {
    if (!isOverdue(task, today)) continue;
    const days = daysOverdue(task.due_date, today);
    const assignees = new Set<string>();
    if (task.assigned_to) assignees.add(task.assigned_to);
    for (const id of task.assignee_user_ids ?? []) if (id) assignees.add(id);

    if (shouldNudgeAssignee(days)) {
      for (const userId of assignees) {
        out.push({
          taskId: task.id,
          orgId: task.org_id,
          userId,
          kind: "overdue",
          daysOverdue: days,
          title: `Overdue: ${task.title}`,
          body: `This task is ${plural(days, "day")} overdue.`,
        });
      }
    }

    if (shouldEscalate(days)) {
      const who = assignees.size > 0 ? "Its assignee hasn't finished it." : "Nobody is assigned to it.";
      for (const userId of leaders) {
        if (assignees.has(userId)) continue; // already nudged as the assignee
        out.push({
          taskId: task.id,
          orgId: task.org_id,
          userId,
          kind: "escalation",
          daysOverdue: days,
          title: `Task ${plural(days, "day")} overdue: ${task.title}`,
          body: who,
        });
      }
    }
  }
  return out;
}
