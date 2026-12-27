import type { SupabaseClient } from "@supabase/supabase-js";

/** Columns added in migration 006 / 030 — may be missing on older DBs. */
export const OPTIONAL_TASK_COLUMNS = [
  "is_recurring",
  "recurrence_rule",
  "attachment_urls",
  "point_reward",
  "point_reward_recipient",
  "point_reward_open",
  "custom_reward_text",
  "completed_by",
] as const;

function stripOptionalColumns(payload: Record<string, unknown>): Record<string, unknown> {
  const next = { ...payload };
  for (const key of OPTIONAL_TASK_COLUMNS) {
    delete next[key];
  }
  return next;
}

function isOptionalColumnError(message: string): boolean {
  return OPTIONAL_TASK_COLUMNS.some((col) => message.includes(col));
}

export async function insertTaskRow(
  supabase: SupabaseClient,
  payload: Record<string, unknown>,
) {
  let result = await supabase.from("tasks").insert(payload).select().single();
  if (result.error && isOptionalColumnError(result.error.message)) {
    result = await supabase.from("tasks").insert(stripOptionalColumns(payload)).select().single();
  }
  return result;
}

type Person = { user_id: string | null; member_id: string | null; assignee_name: string };

/** Adds a task and its people together, or neither (migration 362). A key used before answers 23505. */
export async function createTask(supabase: SupabaseClient, task: Record<string, unknown>, people: Person[]) {
  return supabase.rpc("create_task", { p_task: task, p_people: people });
}

/** Changes a task, and its people when they are given, together or not at all. */
export async function changeTask(supabase: SupabaseClient, taskId: string, changes: Record<string, unknown>, people: Person[] | null) {
  return supabase.rpc("change_task", { p_task_id: taskId, p_changes: changes, p_people: people });
}
