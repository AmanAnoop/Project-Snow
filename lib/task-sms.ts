import type { SupabaseClient } from "@supabase/supabase-js";
import { isTwilioConfigured } from "@/lib/integrations";
import { isOrgInQuietHours, sendMassSms } from "@/lib/twilio";
import { publicAppUrl } from "@/lib/supabase/public-config";
import { createServiceClient } from "@/lib/supabase/server";

/** Link to the task list through the shared link helper; none rather than a broken one. */
function tasksLink(): string {
  try {
    return ` ${publicAppUrl("/tasks")}`;
  } catch {
    return "";
  }
}

export interface TaskSmsNotifyResult {
  sent: number;
  failed: number;
  skipped: number;
  message?: string;
}

function taskSmsBody(opts: {
  title: string;
  dueDate?: string | null;
  priority?: string;
}): string {
  const due = opts.dueDate ? ` Due ${opts.dueDate}.` : "";
  const link = tasksLink();
  return (
    `New task: "${opts.title}".${due}`
    + (opts.priority && opts.priority !== "medium" ? ` Priority: ${opts.priority}.` : "")
    + link
  ).trim();
}

/** Text all assignees with a phone on file. */
export async function notifyTaskAssigneesViaSms(
  supabase: SupabaseClient,
  params: {
    orgId: string;
    taskId: string;
    title: string;
    dueDate?: string | null;
    priority?: string;
    actorId?: string;
    memberIds?: string[];
    userIds?: string[];
  },
): Promise<TaskSmsNotifyResult> {
  if (!isTwilioConfigured()) {
    return {
      sent: 0,
      failed: 0,
      skipped: 0,
      message: "Texting is not set up yet, so no text was sent. The task was saved.",
    };
  }

  if ((await isOrgInQuietHours(params.orgId))) {
    return {
      sent: 0,
      failed: 0,
      skipped: 0,
      message: "It is quiet hours (9 PM to 9 AM), so no text was sent. The task was saved.",
    };
  }

  const memberIds = new Set(params.memberIds ?? []);
  const userIds = new Set(params.userIds ?? []);

  if (memberIds.size === 0 && userIds.size === 0) {
    const { data: assignees } = await supabase
      .from("task_assignees")
      .select("member_id, user_id")
      .eq("task_id", params.taskId);
    for (const row of assignees ?? []) {
      if (row.member_id) memberIds.add(String(row.member_id));
      if (row.user_id) userIds.add(String(row.user_id));
    }
    const { data: task } = await supabase
      .from("tasks")
      .select("assigned_to")
      .eq("id", params.taskId)
      .maybeSingle();
    if (task?.assigned_to) userIds.add(String(task.assigned_to));
  }

  // Phone numbers are private (members cannot read each other's), so they are
  // read with the server's own key, limited to this chapter and to the people
  // assigned to a task the caller could already see.
  const service = await createServiceClient();
  let query = service
    .from("member_profiles")
    .select("id, user_id, full_name, phone")
    .eq("org_id", params.orgId)
    .not("phone", "is", null);

  if (memberIds.size > 0) {
    query = query.in("id", [...memberIds]);
  } else if (userIds.size > 0) {
    query = query.in("user_id", [...userIds]);
  } else {
    return { sent: 0, failed: 0, skipped: 0, message: "No one is assigned yet, so no text was sent." };
  }

  const { data: members } = await query;
  const recipients = (members ?? [])
    .filter((m) => m.phone && String(m.phone).trim())
    .map((m) => ({ phone: String(m.phone).trim(), name: String(m.full_name ?? "Member") }));

  if (recipients.length === 0) {
    return {
      sent: 0,
      failed: 0,
      skipped: 0,
      message: "No one assigned has a phone number on the roster, so no text was sent.",
    };
  }

  const { data: orgRow } = await supabase
    .from("organizations")
    .select("name")
    .eq("id", params.orgId)
    .maybeSingle();

  const body = taskSmsBody({
    title: params.title,
    dueDate: params.dueDate,
    priority: params.priority,
  });
  const orgName = orgRow?.name ? String(orgRow.name) : undefined;

  const results = await sendMassSms(recipients, body, undefined, { orgName, orgId: params.orgId, trackDelivery: true });
  const sent = results.filter((r) => r.status !== "failed" && !r.error).length;
  const failed = results.length - sent;

  if (params.actorId) {
    await supabase.from("audit_logs").insert({
      org_id: params.orgId,
      actor_id: params.actorId,
      action: "task_sms_sent",
      resource_type: "tasks",
      resource_id: params.taskId,
      metadata: { recipient_count: recipients.length, sent, failed },
    });
  }

  return {
    sent,
    failed,
    skipped: 0,
    message: sent > 0 ? `Sent ${sent} text message${sent > 1 ? "s" : ""}` : "No texts could be sent. Check the phone numbers on the roster.",
  };
}
