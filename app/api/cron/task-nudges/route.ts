import { cronJob, notifyOnce, collectPages } from "@/lib/cron-auth";
import { getJobTimeZones } from "../time-zones";
import { addDaysToKey, todayInZone } from "@/lib/datetime";
import { planTaskNudges, type NudgeTask } from "@/lib/task-escalation";

/**
 * Daily: in-app nudges for overdue open tasks (no SMS). The assignee hears
 * on days 1, 3, 7 and weekly after; from day 3 the president (or owner)
 * hears too. Who and when is decided in `lib/task-escalation.ts`.
 */
export const GET = cronJob("task-nudges", async (supabase) => {

  const now = new Date();
  // Superset: every zone's "today" is at most one day ahead of UTC's.
  const latestDue = addDaysToKey(now.toISOString().slice(0, 10), 1);

  const rows = await collectPages((first, last) => supabase
    .from("tasks")
    .select("id, org_id, title, status, due_date, assigned_to, assigned_position")
    .in("status", ["todo", "in_progress"])
    .not("due_date", "is", null)
    .lt("due_date", latestDue).order("id").range(first, last));

  const tasks = (rows ?? []) as NudgeTask[];
  if (tasks.length === 0) return { notified: 0, tasksScanned: 0, at: now.toISOString() };

  const extra = new Map<string, string[]>();
  for (let i = 0; i < tasks.length; i += 100) {
    const ids = tasks.slice(i, i + 100).map((t) => t.id);
    const assignees = await collectPages((first, last) => supabase.from("task_assignees").select("task_id, user_id").in("task_id", ids).order("id").range(first, last));
    for (const a of assignees ?? []) {
      if (!a.user_id) continue;
      const list = extra.get(String(a.task_id)) ?? [];
      list.push(String(a.user_id));
      extra.set(String(a.task_id), list);
    }
  }

  const byOrg = new Map<string, NudgeTask[]>();
  for (const t of tasks) {
    const list = byOrg.get(t.org_id) ?? [];
    list.push({ ...t, assignee_user_ids: extra.get(t.id) ?? [] });
    byOrg.set(t.org_id, list);
  }
  const orgIds = [...byOrg.keys()];
  const zones = await getJobTimeZones(supabase, orgIds);


  let notified = 0;
  let skipped = 0;

  for (const [orgId, orgTasks] of byOrg) {
    const people = await collectPages((first, last) => supabase.from("org_members")
      .select("user_id, role").eq("org_id", orgId).in("role", ["president", "owner"])
      .not("status", "in", "(removed,pending_invite)").order("id").range(first, last));
    const nudges = planTaskNudges(orgTasks, {
      timeZone: zones.get(orgId) ?? "America/Chicago",
      presidentIds: people.filter((p) => p.role === "president").map((p) => String(p.user_id)),
      ownerIds: people.filter((p) => p.role === "owner").map((p) => String(p.user_id)),
    }, now);

    for (const n of nudges) {
      const link = `/tasks?task=${n.taskId}`;
      // A re-run on the same day must not nudge twice. Type "task_due" so the
      // member's "Task due soon" preference covers it; the link names the task.

      const sent = await notifyOnce(supabase, "task-nudges", `${n.taskId}:${todayInZone(zones.get(orgId) ?? "America/Chicago", now)}`, {
        userId: n.userId,
        orgId,
        type: "task_due",
        title: n.title,
        body: n.body,
        link,
      });
      if (sent) notified += 1;
      else skipped += 1;
    }
  }

  return { notified, skipped, tasksScanned: tasks.length, at: now.toISOString() };
});
