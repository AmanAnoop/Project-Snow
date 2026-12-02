import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { notifyTaskAssigneesViaSms } from "@/lib/task-sms";

/** POST — send task assignment reminder SMS to assignees (Twilio). */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid, taskId: uuid }), permission: "send_mass_texts" },
  async ({ supabase, user, orgId, body: { taskId } }) => {
  const { data: task, error } = await supabase
    .from("tasks")
    .select("id, org_id, title, due_date, priority")
    .eq("id", taskId)
    .eq("org_id", orgId)
    .maybeSingle();

  if (error || !task) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  const sms = await notifyTaskAssigneesViaSms(supabase, {
    orgId,
    taskId,
    title: task.title,
    dueDate: task.due_date,
    priority: task.priority,
    actorId: user.id,
  });

  if (sms.sent === 0 && sms.message) {
    const status = sms.message.includes("not configured") ? 503 : 400;
    return NextResponse.json({ ...sms }, { status });
  }

  return NextResponse.json(sms);
  },
);
