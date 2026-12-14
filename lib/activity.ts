/**
 * Activity log: what happened to a record, shown as its timeline.
 *
 * Entries are readable by the whole organization, so never put private
 * details (hardship reasons, medical notes, standards findings) in `summary`
 * or `metadata`. Logging never breaks the action that caused it: a failure
 * (for example before migration 078 is applied) is swallowed.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export type ActivityEntity =
  | "event"
  | "task"
  | "risk_checklist"
  | "reimbursement"
  | "payment"
  | "form"
  | "trip"
  | "campaign"
  | "pnm";

export interface ActivityInput {
  orgId: string;
  actorId: string | null;
  entityType: ActivityEntity;
  entityId: string;
  action: string;
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface ActivityEvent {
  id: string;
  actor_id: string | null;
  actor_name?: string | null;
  entity_type: ActivityEntity;
  entity_id: string;
  action: string;
  summary: string;
  created_at: string;
}

const ACTION_RE = /^[a-z_]{1,48}$/;

export async function logActivity(supabase: SupabaseClient, input: ActivityInput): Promise<void> {
  if (!ACTION_RE.test(input.action)) return;
  try {
    await supabase.from("activity_events").insert({
      org_id: input.orgId,
      actor_id: input.actorId,
      entity_type: input.entityType,
      entity_id: input.entityId,
      action: input.action,
      summary: input.summary.slice(0, 500),
      metadata: input.metadata ?? {},
    });
  } catch {
    // Timeline is best-effort.
  }
}

/** Timeline for one record, newest first, with actor names attached. */
export async function loadActivity(
  supabase: SupabaseClient,
  orgId: string,
  entityType: ActivityEntity,
  entityId: string,
  limit = 50,
): Promise<ActivityEvent[]> {
  const { data, error } = await supabase
    .from("activity_events")
    .select("id, actor_id, entity_type, entity_id, action, summary, created_at")
    .eq("org_id", orgId)
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  const actorIds = [...new Set(data.map((r) => r.actor_id).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (actorIds.length > 0) {
    const { data: people } = await supabase.from("profiles").select("id, full_name, preferred_name").in("id", actorIds);
    for (const p of people ?? []) names.set(String(p.id), String(p.preferred_name || p.full_name || ""));
  }
  return data.map((r) => ({ ...(r as ActivityEvent), actor_name: r.actor_id ? names.get(String(r.actor_id)) ?? null : null }));
}
