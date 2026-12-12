import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { createServiceClient } from "@/lib/supabase/server";
import { createNotification } from "@/lib/notifications";
import { loadOrgTimeZones } from "@/lib/org-time-zone";
import { addDaysToKey } from "@/lib/datetime";
import { planTaskNudges, type NudgeTask } from "@/lib/task-escalation";

/**
 * Daily: in-app nudges for overdue open tasks (no SMS). The assignee hears
 * on days 1, 3, 7 and weekly after; from day 3 the president (or owner)
 * hears too. Who and when is decided in `lib/task-escalation.ts`.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createServiceClient();
  const now = new Date();
  // Superset: every zone's "today" is at most one day ahead of UTC's.
  const latestDue = addDaysToKey(now.toISOString().slice(0, 10), 1);

  const { data: rows, error } = await supabase
    .from("tasks")
    .select("id, org_id, title, status, due_date, assigned_to, assigned_position")
    .in("status", ["todo", "in_progress"])
    .not("due_date", "is", null)
    .lt("due_date", latestDue)
    .limit(5000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const tasks = (rows ?? []) as NudgeTask[];
  if (tasks.length === 0) return NextResponse.json({ notified: 0, tasksScanned: 0, at: now.toISOString() });

  const extra = new Map<string, string[]>();
  for (let i = 0; i < tasks.length; i += 500) {
    const ids = tasks.slice(i, i + 500).map((t) => t.id);
    const { data: assignees } = await supabase.from("task_assignees").select("task_id, user_id").in("task_id", ids);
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
  const zones = await loadOrgTimeZones(supabase, orgIds);

  const { data: leaders } = await supabase
    .from("org_members")
    .select("org_id, user_id, role")
    .in("org_id", orgIds)
    .in("role", ["president", "owner"])
    .not("status", "in", "(removed,pending_invite)");

  const since = new Date(now.getTime() - 20 * 60 * 60 * 1000).toISOString();
  let notified = 0;
  let skipped = 0;

  for (const [orgId, orgTasks] of byOrg) {
    const people = (leaders ?? []).filter((l) => String(l.org_id) === orgId);
    const nudges = planTaskNudges(orgTasks, {
      timeZone: zones.get(orgId) ?? "America/Chicago",
      presidentIds: people.filter((p) => p.role === "president").map((p) => String(p.user_id)),
      ownerIds: people.filter((p) => p.role === "owner").map((p) => String(p.user_id)),
    }, now);

    for (const n of nudges) {
      const link = `/tasks?task=${n.taskId}`;
      // A re-run on the same day must not nudge twice. Type "task_due" so the
      // member's "Task due soon" preference covers it; the link names the task.
      const { data: recent } = await supabase
        .from("notifications")
        .select("id")
        .eq("user_id", n.userId)
        .eq("type", "task_due")
        .eq("link", link)
        .gte("created_at", since)
        .limit(1);
      if (recent?.length) { skipped += 1; continue; }

      const { error: notifyErr } = await createNotification(supabase, {
        userId: n.userId,
        orgId,
        type: "task_due",
        title: n.title,
        body: n.body,
        link,
      });
      if (!notifyErr) notified += 1;
    }
  }

  return NextResponse.json({ notified, skipped, tasksScanned: tasks.length, at: now.toISOString() });
}
