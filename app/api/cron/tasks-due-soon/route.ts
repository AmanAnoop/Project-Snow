import { cronJob, notifyOnce, collectPages } from "@/lib/cron-auth";

export const GET = cronJob("tasks-due-soon", async (supabase) => {

  const today = new Date();
  const inThree = new Date(today);
  inThree.setDate(inThree.getDate() + 3);
  const todayStr = today.toISOString().slice(0, 10);
  const inThreeStr = inThree.toISOString().slice(0, 10);

  const tasks = await collectPages((first, last) => supabase
    .from("tasks")
    .select("id, org_id, title, due_date, assigned_to")
    .not("status", "in", '("done","cancelled")')
    .gte("due_date", todayStr)
    .lte("due_date", inThreeStr).order("id").range(first, last));


  let notified = 0;

  for (const task of tasks ?? []) {
    const userIds = new Set<string>();
    if (task.assigned_to) userIds.add(String(task.assigned_to));

    const assignees = await collectPages((first, last) => supabase
      .from("task_assignees")
      .select("user_id")
      .eq("task_id", task.id).order("id").range(first, last));
    for (const a of assignees ?? []) {
      if (a.user_id) userIds.add(String(a.user_id));
    }

    for (const userId of userIds) {

      const sent = await notifyOnce(supabase, "tasks-due-soon", `${task.id}:${task.due_date}:${todayStr}`, {
        userId,
        orgId: String(task.org_id),
        type: "task_due",
        title: `Task due soon: ${task.title}`,
        body: task.due_date ? `Due ${task.due_date}` : undefined,
        link: "/tasks",
      });
      if (sent) notified += 1;
    }
  }

  return { notified, tasksScanned: tasks?.length ?? 0, at: new Date().toISOString() };
});
