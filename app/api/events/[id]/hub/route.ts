import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { can, type RoleName } from "@/lib/permissions";
import { applyEventBlueprint, type HubEvent } from "@/lib/event-hub";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { logActivity } from "@/lib/activity";

/**
 * Everything attached to an event: risk checklist (items, approvals, what is
 * still blocking), tasks, forms, budget, reimbursements and trip. RLS limits
 * every query to the caller's organization.
 */

async function loadEvent(supabase: Awaited<ReturnType<typeof createClient>>, id: string) {
  const { data } = await supabase
    .from("events")
    .select("id, org_id, title, type, starts_at, ends_at, alcohol, off_campus, expected_attendance, risk_approved, status, awaiting_risk_approval")
    .eq("id", id)
    .maybeSingle();
  return data as (HubEvent & { risk_approved: boolean | null }) | null;
}

async function roleIn(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, orgId: string) {
  const { data } = await supabase
    .from("org_members")
    .select("role, status")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!data || data.status === "removed" || data.status === "pending_invite") return null;
  return String(data.role) as RoleName;
}

const STORAGE_PREFIX = "storage:documents/";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Event not found" }, { status: 404 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const event = await loadEvent(supabase, id);
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });
  const role = await roleIn(supabase, user.id, event.org_id);
  if (!role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { data: checklist } = await supabase
    .from("risk_checklists")
    .select("id, tier, approved, template_model")
    .eq("event_id", id)
    .eq("template_model", true)
    .maybeSingle();

  const [items, approvals, needed, blockers, tasks, forms, budget, reimbs, trip] = await Promise.all([
    checklist
      ? supabase.from("risk_checklist_items").select("*").eq("checklist_id", checklist.id).order("sort_order")
      : Promise.resolve({ data: [] }),
    checklist
      ? supabase.from("risk_approvals").select("approval_role, approved_by, approved_at").eq("checklist_id", checklist.id)
      : Promise.resolve({ data: [] }),
    checklist ? supabase.rpc("risk_approvals_needed", { p_checklist_id: checklist.id }) : Promise.resolve({ data: [] }),
    checklist ? supabase.rpc("risk_item_blockers", { p_checklist_id: checklist.id }) : Promise.resolve({ data: [] }),
    supabase
      .from("tasks")
      .select("id, title, status, due_date, assigned_to, assignee_name, assigned_position, blueprint_key")
      .eq("event_id", id)
      .order("due_date", { ascending: true, nullsFirst: false }),
    supabase.from("forms").select("id, title, type, description, is_required, due_date").eq("event_id", id),
    supabase.from("budgets").select("id, label, total_budget, budget_lines(id, category, type, budgeted, actual)").eq("event_id", id).maybeSingle(),
    supabase.from("reimbursements").select("id, amount, status, category, description, submitted_by_name").eq("event_id", id),
    supabase.from("greek_travel_trips").select("id, name, start_date, end_date, status").eq("event_id", id).maybeSingle(),
  ]);

  // Proof files live in the private documents bucket: hand out short-lived links.
  const itemRows = (items.data ?? []) as Array<Record<string, unknown>>;
  for (const row of itemRows) {
    const url = String(row.proof_url ?? "");
    if (url.startsWith(STORAGE_PREFIX)) {
      const { data } = await supabase.storage.from("documents").createSignedUrl(url.slice(STORAGE_PREFIX.length), 600);
      row.proof_view_url = data?.signedUrl ?? null;
    } else if (url) row.proof_view_url = url;
  }

  // Names for people fields and approvers.
  const memberIds = [...new Set(itemRows.flatMap((r) => (r.people as string[] | null) ?? []))];
  const { data: people } = memberIds.length
    ? await supabase.from("member_profiles").select("id, full_name, preferred_name").in("id", memberIds)
    : { data: [] };

  return NextResponse.json({
    event,
    role,
    canManage: can(role, "manage_events") || can(role, "manage_incidents"),
    checklist: checklist
      ? {
          ...checklist,
          items: itemRows,
          approvals: approvals.data ?? [],
          approvalsNeeded: (needed.data as string[] | null) ?? [],
          itemBlockers: (blockers.data as string[] | null) ?? [],
        }
      : null,
    people: people ?? [],
    tasks: tasks.data ?? [],
    forms: forms.data ?? [],
    budget: budget.data ?? null,
    reimbursements: reimbs.data ?? [],
    trip: trip.data ?? null,
  });
}

/** Create (or top up) the event's blueprint: checklist, tasks, forms, budget. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Event not found" }, { status: 404 });
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const event = await loadEvent(supabase, id);
  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });
  const role = await roleIn(supabase, user.id, event.org_id);
  if (!role || !(can(role, "manage_events") || can(role, "manage_incidents"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const timeZone = await loadOrgTimeZone(supabase, event.org_id);
  const result = await applyEventBlueprint(supabase, event, { actorId: user.id, timeZone });
  await logActivity(supabase, {
    orgId: event.org_id,
    actorId: user.id,
    entityType: "event",
    entityId: id,
    action: "blueprint_applied",
    summary: `set up the event plan (${result.created.tasks} tasks, ${result.created.items} risk items, ${result.created.forms} forms)`,
  });
  return NextResponse.json(result, { status: result.errors.length ? 207 : 200 });
}
