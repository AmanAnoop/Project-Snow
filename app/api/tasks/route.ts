import { NextResponse } from "next/server";
import { z } from "zod";
import { dbError } from "@/lib/api/errors";
import { logActivity } from "@/lib/activity";
import { removeFilesNow } from "@/lib/removed-files";
import { privatePathOf } from "@/lib/supabase/private-files";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/server";
import { createNotification } from "@/lib/notifications";
import { resolveAssignees, namedOn, peopleOf, resolveMembers, type ResolvedAssignee } from "@/lib/task-assignee";
import { notifyTaskAssigneesViaSms } from "@/lib/task-sms";
import { requirePermission } from "@/lib/api-org-role";

/** Texting assignees costs money and reaches phones, so it needs the mass-text permission. */
async function maySendTaskSms(supabase: Parameters<typeof requirePermission>[0], orgId: string) {
  return (await requirePermission(supabase, orgId, "send_mass_texts")) === null;
}
import { changeTask, createTask } from "@/lib/tasks-db";
import { loadPositionTitles, resolvePositionAssignee } from "@/lib/positions-db";
import { positionTitleForKey } from "@/lib/positions";

const NOT_HERE = "Someone you picked isn't in this chapter any more. Pick again.";
const sameSet = (a: unknown[], b: unknown[]) => a.length === b.length && new Set([...a, ...b].map(String)).size === new Set(a.map(String)).size;

function parsePositionKey(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const key = String(value);
  return /^[a-z0-9_]{1,48}$/.test(key) ? key : undefined;
}

async function awardTaskPointReward(
  supabase: Awaited<ReturnType<typeof createClient>>,
  opts: {
    orgId: string;
    taskId: string;
    taskTitle: string;
    reward: number;
    recipientMode: string;
    actorUserId: string;
  },
) {
  const memberIds: string[] = [];
  if (opts.recipientMode === "assignees") {
    const { data: assignees } = await supabase
      .from("task_assignees")
      .select("member_id")
      .eq("task_id", opts.taskId);
    for (const row of assignees ?? []) {
      if (row.member_id) memberIds.push(String(row.member_id));
    }
  } else {
    const { data: member } = await supabase
      .from("member_profiles")
      .select("id")
      .eq("org_id", opts.orgId)
      .eq("user_id", opts.actorUserId)
      .maybeSingle();
    if (member?.id) memberIds.push(String(member.id));
  }

  for (const memberId of [...new Set(memberIds)]) {
    await supabase.from("member_point_entries").insert({
      org_id: opts.orgId,
      member_id: memberId,
      points: opts.reward,
      reason: `Completed task: ${opts.taskTitle}`,
      entry_type: "earned",
      created_by: opts.actorUserId,
    });
  }
}

function normalizeAssigneeNames(body: Record<string, unknown>): string[] {
  if (Array.isArray(body.assigneeNames)) {
    return body.assigneeNames.map((n) => String(n).trim()).filter(Boolean);
  }
  if (body.assigneeName) {
    return [String(body.assigneeName).trim()].filter(Boolean);
  }
  return [];
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .eq("org_id", orgId)
    .neq("status", "cancelled")
    .order("priority")
    .order("due_date", { ascending: true, nullsFirst: false });

  if (error) return dbError(error, { where: "tasks.GET" });

  const taskIds = (data ?? []).map((t) => t.id);
  const assigneeMap: Record<string, Array<{ user_id: string; assignee_name: string | null; member_id: string | null }>> = {};

  if (taskIds.length > 0) {
    const { data: assignees } = await supabase
      .from("task_assignees")
      .select("task_id, user_id, assignee_name, member_id")
      .in("task_id", taskIds);
    for (const row of assignees ?? []) {
      const tid = String(row.task_id);
      if (!assigneeMap[tid]) assigneeMap[tid] = [];
      assigneeMap[tid].push(row as { user_id: string; assignee_name: string | null; member_id: string | null });
    }
  }

  const positionTitles = await loadPositionTitles(
    supabase,
    orgId,
    (data ?? []).map((t) => String(t.assigned_position ?? "")),
  );
  const enriched = (data ?? []).map((t) => ({
    ...t,
    assignees: assigneeMap[t.id] ?? [],
    position_title: t.assigned_position ? positionTitleForKey(String(t.assigned_position), positionTitles) : null,
  }));

  return NextResponse.json(enriched);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const {
    orgId,
    title,
    description,
    priority,
    dueDate,
    tags,
    isRecurring,
    assigneeMemberIds,
    notifyViaSms,
    pointReward,
    pointRewardRecipient,
    pointRewardOpen,
    customRewardText,
  } = body;
  if (!orgId || !title?.trim()) {
    return NextResponse.json({ error: "orgId and title required" }, { status: 400 });
  }
  // The same for every try from one form. It becomes the task's id, so a try sent again never makes a second task.
  const clientKey = z.string().uuid().safeParse(body.clientKey).data;

  const memberIds: string[] = Array.isArray(assigneeMemberIds)
    ? assigneeMemberIds.map(String)
    : [];

  let resolved: ResolvedAssignee[];
  if (memberIds.length > 0) {
    try {
      const picked = await resolveMembers(supabase, orgId, memberIds);
      if (!picked) return NextResponse.json({ error: NOT_HERE }, { status: 400 });
      resolved = picked;
    } catch (err) {
      return dbError(err, { where: "tasks.POST.people", fallback: "We couldn't look up who you picked, so nothing was added. Try again." });
    }
  } else {
    resolved = await resolveAssignees(supabase, orgId, normalizeAssigneeNames(body));
  }

  // Assigned to a position: its current holder does it (and the task moves
  // when the position changes hands).
  const positionKey = parsePositionKey(body.assignedPosition);
  if (positionKey) {
    const { position, assignee } = await resolvePositionAssignee(supabase, orgId, positionKey);
    if (!position) return NextResponse.json({ error: "That position doesn't exist" }, { status: 400 });
    resolved = assignee ? [assignee] : [];
  }

  const insertPayload: Record<string, unknown> = {
    ...(clientKey ? { id: clientKey } : {}),
    org_id: orgId,
    created_by: user.id,
    title: title.trim(),
    description: description || null,
    priority: priority ?? "medium",
    due_date: dueDate || null,
    ...namedOn(resolved),
    status: "todo",
    tags: tags ?? [],
  };
  if (positionKey) insertPayload.assigned_position = positionKey;

  if (isRecurring !== undefined) {
    insertPayload.is_recurring = Boolean(isRecurring);
  }
  if (pointReward !== undefined) {
    insertPayload.point_reward = Math.max(0, Number(pointReward) || 0);
  }
  if (pointRewardRecipient === "assignees" || pointRewardRecipient === "completer") {
    insertPayload.point_reward_recipient = pointRewardRecipient;
  }
  if (pointRewardOpen !== undefined) {
    insertPayload.point_reward_open = Boolean(pointRewardOpen);
  }
  if (customRewardText !== undefined) {
    insertPayload.custom_reward_text = customRewardText ? String(customRewardText).trim() : null;
  }

  // The task and its people are saved together, so a task that exists always has its
  // people, and a try that fails or comes second leaves nothing to take back.
  const wanted = peopleOf(resolved);
  const { data, error } = await createTask(supabase, insertPayload, wanted);
  if (error && clientKey && error.code === "23505") {
    const { data: made } = await supabase.from("tasks").select("*").eq("id", clientKey).eq("org_id", orgId).eq("created_by", user.id).maybeSingle();
    if (made) {
      const { data: has, error: readError } = await supabase.from("task_assignees").select("task_id, user_id, assignee_name, member_id").eq("task_id", clientKey);
      // Without knowing who it is for, this can't be called the same task.
      if (readError) return dbError(readError, { where: "tasks.POST.retry", fallback: "We couldn't check your first try. Try again." });
      const people = has ?? [];
      const details = ["title", "description", "due_date", "assignee_name", "assigned_to"] as const;
      const same = details.every((field) => (made[field] ?? null) === (insertPayload[field] ?? null))
        && sameSet(people.map((p) => p.member_id ?? p.user_id), wanted.map((p) => p.member_id ?? p.user_id));
      // An earlier try was saved with other details. Never call that a success: say what is there.
      if (!same) {
        return NextResponse.json({
          error: "This task was already added, with other details.", already: true,
          saved: { id: made.id, title: made.title, dueDate: made.due_date ?? null, who: people.length ? people.map((p) => String(p.assignee_name ?? "Someone")) : made.assignee_name ? [String(made.assignee_name)] : [] },
        }, { status: 409 });
      }
      return NextResponse.json({ ...made, assignees: people });
    }
  }
  if (error) return dbError(error, { where: "tasks.POST", fallback: "The task wasn't added. Try again." });

  if (resolved.length) {
    const service = await createServiceClient();
    for (const assignee of resolved) {
      if (!assignee.userId) continue;
      await createNotification(service, {
        userId: assignee.userId,
        orgId,
        type: "task_due",
        title: "New task assigned",
        body: data.title,
        link: "/tasks",
      });
    }
  }

  let sms: Awaited<ReturnType<typeof notifyTaskAssigneesViaSms>> | undefined;
  if (notifyViaSms && (resolved.length > 0 || memberIds.length > 0) && (await maySendTaskSms(supabase, orgId))) {
    sms = await notifyTaskAssigneesViaSms(supabase, {
      orgId,
      taskId: data.id,
      title: data.title,
      dueDate: data.due_date,
      priority: data.priority,
      actorId: user.id,
      memberIds: memberIds.length ? memberIds : resolved.map((r) => r.memberId).filter(Boolean) as string[],
      userIds: resolved.map((r) => r.userId).filter(Boolean) as string[],
    });
  }

  const { data: full } = await supabase.from("tasks").select("*").eq("id", data.id).single();
  const { data: assignees } = await supabase
    .from("task_assignees")
    .select("task_id, user_id, assignee_name, member_id")
    .eq("task_id", data.id);

  return NextResponse.json({ ...full, assignees: assignees ?? [], sms }, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const {
    id,
    status,
    assignee_name: assigneeName,
    assigneeNames,
    assigneeMemberIds,
    notifyViaSms,
    is_recurring: isRecurringSnake,
    isRecurring: isRecurringCamel,
    assignedPosition,
    ...rest
  } = body;
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const { data: existing } = await supabase
    .from("tasks")
    .select("org_id, title, due_date, priority, status, point_reward, point_reward_recipient")
    .eq("id", id)
    .single();
  if (!existing) return NextResponse.json({ error: "Task not found" }, { status: 404 });

  // The task decides the chapter, not the request.
  const orgId = String(existing.org_id);
  const updates: Record<string, unknown> = { ...rest };
  delete updates.org_id;
  if (rest.attachment_urls !== undefined) {
    // Kept as paths, never links. Older ones hold a full address and become a path here.
    const files = ((Array.isArray(rest.attachment_urls) ? rest.attachment_urls : [null]) as unknown[]).map((file) => privatePathOf("documents", file ? String(file) : null, { orgId }));
    if (files.some((file) => file === null)) return NextResponse.json({ error: "One of the files could not be used. Upload it again." }, { status: 400 });
    updates.attachment_urls = [...new Set(files)];
  }
  if (rest.pointReward !== undefined) {
    updates.point_reward = Math.max(0, Number(rest.pointReward) || 0);
    delete updates.pointReward;
  }
  if (rest.pointRewardRecipient === "assignees" || rest.pointRewardRecipient === "completer") {
    updates.point_reward_recipient = rest.pointRewardRecipient;
    delete updates.pointRewardRecipient;
  }
  if (rest.pointRewardOpen !== undefined) {
    updates.point_reward_open = Boolean(rest.pointRewardOpen);
    delete updates.pointRewardOpen;
  }
  if (rest.customRewardText !== undefined) {
    updates.custom_reward_text = rest.customRewardText ? String(rest.customRewardText).trim() : null;
    delete updates.customRewardText;
  }
  if (status) {
    updates.status = status;
    if (status === "done") {
      updates.completed_at = new Date().toISOString();
      updates.completed_by = user.id;
    } else {
      updates.completed_at = null;
      updates.completed_by = null;
    }
  }
  const recurring = isRecurringSnake ?? isRecurringCamel;
  if (recurring !== undefined) {
    updates.is_recurring = Boolean(recurring);
  }

  const namesToSync =
    assigneeNames !== undefined
      ? (assigneeNames as string[]).map((n) => String(n).trim()).filter(Boolean)
      : assigneeName !== undefined
        ? [String(assigneeName).trim()].filter(Boolean)
        : null;

  let resolvedMemberIds: string[] = [];
  /** Who it is for from now on. Null leaves them as they are. */
  let people: ResolvedAssignee[] | null = null;
  const positionKey = parsePositionKey(assignedPosition);
  if (assignedPosition !== undefined && positionKey === undefined) {
    return NextResponse.json({ error: "Invalid position" }, { status: 400 });
  }

  try {
    if (positionKey) {
      const { position, assignee } = await resolvePositionAssignee(supabase, orgId, positionKey);
      if (!position) return NextResponse.json({ error: "That position doesn't exist" }, { status: 400 });
      updates.assigned_position = positionKey;
      people = assignee ? [assignee] : [];
    } else if (Array.isArray(assigneeMemberIds)) {
      people = await resolveMembers(supabase, orgId, assigneeMemberIds.map(String));
      if (!people) return NextResponse.json({ error: NOT_HERE }, { status: 400 });
    } else if (namesToSync !== null) {
      people = await resolveAssignees(supabase, orgId, namesToSync);
    }
  } catch (err) {
    return dbError(err, { where: "tasks.PATCH.assignees", fallback: "Who the task is for wasn't saved. Try again." });
  }

  if (people) {
    Object.assign(updates, namedOn(people));
    resolvedMemberIds = people.flatMap((p) => (p.memberId ? [p.memberId] : []));
  }

  if (positionKey === null) updates.assigned_position = null;

  // One step: when it fails, the task and the people who were on it stay as they were.
  const { data, error } = await changeTask(supabase, String(id), updates, people && peopleOf(people));
  if (error) return dbError(error, { where: "tasks.PATCH", fallback: "The task wasn't changed. Try again." });
  if (updates.attachment_urls !== undefined) await removeFilesNow();

  if (status && status !== existing.status && orgId) {
    await logActivity(supabase, {
      orgId: String(orgId),
      actorId: user.id,
      entityType: "task",
      entityId: id,
      action: `status_${String(status)}`.replace(/[^a-z_]/g, "_"),
      summary: status === "done" ? "completed the task" : `moved it to ${String(status).replace(/_/g, " ")}`,
    });
  }

  const reward = Number(updates.point_reward ?? existing.point_reward ?? 0);
  const recipientMode = String(
    updates.point_reward_recipient ?? existing.point_reward_recipient ?? "completer",
  );
  if (status === "done" && existing.status !== "done" && reward > 0) {
    // Point entries are officer-write; the reward for finishing a task is
    // recorded by the server.
    await awardTaskPointReward(await createServiceClient(), {
      orgId,
      taskId: id,
      taskTitle: String(existing.title),
      reward,
      recipientMode,
      actorUserId: user.id,
    });
  }

  let sms: Awaited<ReturnType<typeof notifyTaskAssigneesViaSms>> | undefined;
  if (notifyViaSms && orgId && (await maySendTaskSms(supabase, orgId))) {
    sms = await notifyTaskAssigneesViaSms(supabase, {
      orgId,
      taskId: id,
      title: String(updates.title ?? existing.title),
      dueDate: (updates.due_date as string | null | undefined) ?? existing.due_date,
      priority: String(updates.priority ?? existing.priority),
      actorId: user.id,
      memberIds: resolvedMemberIds.length ? resolvedMemberIds : undefined,
    });
  }

  const { data: assignees } = await supabase
    .from("task_assignees")
    .select("task_id, user_id, assignee_name, member_id")
    .eq("task_id", id);

  return NextResponse.json({ ...data, assignees: assignees ?? [], sms });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const { error } = await supabase.from("tasks").delete().eq("id", id);
  if (error) return dbError(error, { where: "tasks.DELETE" });
  await removeFilesNow();
  return NextResponse.json({ success: true });
}
