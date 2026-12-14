/**
 * Writes an event's blueprint (lib/event-blueprint.ts) to the database: the
 * risk checklist and its items, tasks owned by positions, the event's forms
 * and a starting budget. Re-runnable: everything is keyed per event, so
 * applying twice adds only what is missing.
 *
 * Runs with the caller's client, so RLS decides what they may create.
 * Each part is independent: a failure in one is reported, not fatal.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildEventBlueprint, type EventBlueprint } from "@/lib/event-blueprint";
import type { RiskContext } from "@/lib/risk-model";
import { insertTaskRow } from "@/lib/tasks-db";
import { tagsWithType } from "@/lib/task-config";

export interface HubEvent {
  id: string;
  org_id: string;
  title: string;
  type: string | null;
  starts_at: string;
  alcohol: boolean | null;
  off_campus?: boolean | null;
  expected_attendance?: number | null;
}

export interface ApplyResult {
  blueprint: EventBlueprint;
  checklistId: string | null;
  created: { items: number; tasks: number; forms: number; budgetLines: number };
  errors: string[];
}

export function riskContextFor(e: HubEvent): RiskContext {
  return {
    eventType: String(e.type ?? "other"),
    alcohol: Boolean(e.alcohol),
    offCampus: Boolean(e.off_campus),
    expectedAttendance: Math.max(0, Number(e.expected_attendance ?? 0)),
  };
}

/** Who currently holds a position: positions table first, then the role itself. */
async function holderFor(supabase: SupabaseClient, orgId: string, position: string): Promise<string | null> {
  const { data } = await supabase.rpc("org_position_user_ids", { p_org_id: orgId, p_key: position });
  const fromPositions = Array.isArray(data) ? (data[0] as unknown) : null;
  if (typeof fromPositions === "string") return fromPositions;
  const { data: byRole } = await supabase
    .from("org_members")
    .select("user_id")
    .eq("org_id", orgId)
    .eq("role", position)
    .not("status", "in", "(removed,pending_invite)")
    .limit(1);
  return (byRole?.[0]?.user_id as string | undefined) ?? null;
}

export async function applyEventBlueprint(
  supabase: SupabaseClient,
  event: HubEvent,
  opts: { actorId: string; timeZone?: string },
): Promise<ApplyResult> {
  const ctx = riskContextFor(event);
  const blueprint = buildEventBlueprint(ctx, event.starts_at, { timeZone: opts.timeZone });
  const result: ApplyResult = { blueprint, checklistId: null, created: { items: 0, tasks: 0, forms: 0, budgetLines: 0 }, errors: [] };

  // Risk checklist + items.
  {
    const { data: existing } = await supabase
      .from("risk_checklists")
      .select("id")
      .eq("event_id", event.id)
      .eq("template_model", true)
      .maybeSingle();
    let checklistId = existing?.id as string | undefined;
    if (!checklistId) {
      const { data, error } = await supabase
        .from("risk_checklists")
        .insert({
          org_id: event.org_id,
          event_id: event.id,
          completed_by: opts.actorId,
          template_model: true,
          tier: blueprint.tier,
          notes: `Event: ${event.title}`,
          metadata: { context: { alcohol: ctx.alcohol, offCampus: ctx.offCampus, eventType: ctx.eventType }, expected_attendees: ctx.expectedAttendance },
        })
        .select("id")
        .single();
      if (error) result.errors.push(`Risk checklist: ${error.message}`);
      checklistId = data?.id as string | undefined;
    } else {
      await supabase.from("risk_checklists").update({ tier: blueprint.tier }).eq("id", checklistId);
    }
    if (checklistId) {
      result.checklistId = checklistId;
      const rows = blueprint.checklist.map((i, idx) => ({
        org_id: event.org_id,
        checklist_id: checklistId,
        section: i.section,
        section_title: i.sectionTitle,
        key: i.key,
        label: i.label,
        description: i.description ?? null,
        required: i.required,
        proof_kind: i.proof,
        min_people: i.minPeople,
        sort_order: idx,
      }));
      const { data, error } = await supabase
        .from("risk_checklist_items")
        .upsert(rows, { onConflict: "checklist_id,key", ignoreDuplicates: true })
        .select("id");
      if (error) result.errors.push(`Risk items: ${error.message}`);
      result.created.items = data?.length ?? 0;
    }
  }

  // Tasks, owned by positions; due dates counted back from the event.
  {
    const { data: have } = await supabase.from("tasks").select("blueprint_key").eq("event_id", event.id);
    const existing = new Set((have ?? []).map((r) => String(r.blueprint_key ?? "")));
    const holders = new Map<string, string | null>();
    for (const t of blueprint.tasks) {
      if (existing.has(t.key)) continue;
      if (!holders.has(t.position)) holders.set(t.position, await holderFor(supabase, event.org_id, t.position));
      const { error } = await insertTaskRow(supabase, {
        org_id: event.org_id,
        created_by: opts.actorId,
        event_id: event.id,
        blueprint_key: t.key,
        assigned_position: t.position,
        assigned_to: holders.get(t.position) ?? null,
        title: `${t.title} — ${event.title}`,
        due_date: t.dueDate,
        priority: t.daysBefore <= 3 ? "high" : "medium",
        status: "todo",
        tags: tagsWithType(["event"], "event_related"),
      });
      if (error) result.errors.push(`Task "${t.title}": ${error.message}`);
      else result.created.tasks += 1;
    }
  }

  // Forms for attendees (not chapter-wide required: only people going sign them).
  for (const f of blueprint.forms) {
    const { data: exists } = await supabase
      .from("forms")
      .select("id")
      .eq("event_id", event.id)
      .eq("blueprint_key", f.key)
      .maybeSingle();
    if (exists) continue;
    const { error } = await supabase.from("forms").insert({
      org_id: event.org_id,
      event_id: event.id,
      blueprint_key: f.key,
      title: `${f.title} — ${event.title}`,
      description: f.description,
      type: f.type,
      is_required: false,
      fields: f.type === "guest_list"
        ? [{ id: "guest_name", type: "text", label: "Guest name", required: true }, { id: "guest_age_ok", type: "checkbox", label: "My guest is 21 or older", required: false }]
        : [
            { id: "agree", type: "checkbox", label: "I have read and agree to the event rules", required: true },
            { id: "signature", type: "signature", label: "Signature", required: true },
          ],
    });
    if (error) result.errors.push(`Form "${f.title}": ${error.message}`);
    else result.created.forms += 1;
  }

  // Budget: one per event, with the blueprint's lines.
  {
    const { data: existing } = await supabase.from("budgets").select("id").eq("event_id", event.id).maybeSingle();
    if (!existing) {
      const total = blueprint.budget.filter((b) => b.type === "expense").reduce((s, b) => s + b.budgeted, 0);
      const { data: budget, error } = await supabase
        .from("budgets")
        .insert({ org_id: event.org_id, event_id: event.id, label: `${event.title} budget`, period: "event", total_budget: total })
        .select("id")
        .single();
      if (error) result.errors.push(`Budget: ${error.message}`);
      if (budget) {
        const { data, error: lineErr } = await supabase
          .from("budget_lines")
          .insert(blueprint.budget.map((b) => ({ budget_id: budget.id, category: b.category, type: b.type, budgeted: b.budgeted, actual: 0 })))
          .select("id");
        if (lineErr) result.errors.push(`Budget lines: ${lineErr.message}`);
        result.created.budgetLines = data?.length ?? 0;
      }
    }
  }

  return result;
}
