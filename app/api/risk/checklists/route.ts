import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { createClient } from "@/lib/supabase/server";
import { can, type RoleName } from "@/lib/permissions";
import { riskApprovalBlockers } from "@/lib/risk-config";

async function roleForOrg(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  orgId: string,
): Promise<RoleName> {
  const { data } = await supabase
    .from("org_members")
    .select("role")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .neq("status", "removed")
    .maybeSingle();
  return String(data?.role ?? "general_member") as RoleName;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("risk_checklists")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, eventId, items, riskScore, notes, metadata } = body;
  if (!orgId || !items) {
    return NextResponse.json({ error: "orgId and items required" }, { status: 400 });
  }

  const role = await roleForOrg(supabase, user.id, orgId);
  if (!can(role, "manage_incidents")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const insertRow: Record<string, unknown> = {
    org_id: orgId,
    event_id: eventId || null,
    ...items,
    risk_score: riskScore ?? null,
    notes: notes || null,
  };
  if (metadata !== undefined) insertRow.metadata = metadata;

  const { data, error } = await supabase.from("risk_checklists").insert(insertRow).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, approved, eventId } = await request.json();
  if (!id || !orgId) return NextResponse.json({ error: "id and orgId required" }, { status: 400 });

  const role = await roleForOrg(supabase, user.id, orgId);
  if (!can(role, "manage_incidents")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Attach a checklist that has no event to one (it's then approved from the event page).
  if (eventId !== undefined && approved === undefined) {
    const { data: ev } = await supabase.from("events").select("id").eq("id", eventId).eq("org_id", orgId).maybeSingle();
    if (!ev) return NextResponse.json({ error: "Event not found" }, { status: 404 });
    const { data: taken } = await supabase
      .from("risk_checklists")
      .select("id")
      .eq("event_id", eventId)
      .eq("template_model", true)
      .neq("id", id)
      .maybeSingle();
    if (taken) return NextResponse.json({ error: "That event already has a checklist." }, { status: 409 });
    const { data, error } = await supabase
      .from("risk_checklists")
      .update({ event_id: eventId })
      .eq("id", id)
      .eq("org_id", orgId)
      .is("event_id", null)
      .select()
      .maybeSingle();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data) return NextResponse.json({ error: "Checklist not found or already attached" }, { status: 404 });
    return NextResponse.json(data);
  }

  if (approved === true) {
    const { data: current } = await supabase
      .from("risk_checklists")
      .select("*")
      .eq("id", id)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!current) return NextResponse.json({ error: "Checklist not found" }, { status: 404 });
    let event: { alcohol: boolean | null } | null = null;
    if (current.event_id) {
      const { data } = await supabase.from("events").select("alcohol").eq("id", current.event_id).maybeSingle();
      event = data;
    }
    const blockers = riskApprovalBlockers(current, event);
    if (blockers.length > 0) {
      return NextResponse.json(
        { error: `Can't approve yet. Still needed: ${blockers.join(", ")}.`, code: "risk_incomplete", blockers },
        { status: 422 },
      );
    }
  }

  const updates: Record<string, unknown> = {};
  if (approved !== undefined) {
    updates.approved = approved;
    updates.approved_by = approved ? user.id : null;
  }

  const { data, error } = await supabase
    .from("risk_checklists")
    .update(updates)
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  // The database trigger refuses an approval the rule above would refuse.
  if (error) {
    const status = error.code === "P0001" ? 422 : 500;
    return NextResponse.json({ error: error.message, code: status === 422 ? "risk_incomplete" : undefined }, { status });
  }

  await logActivity(supabase, {
    orgId,
    actorId: user.id,
    entityType: "risk_checklist",
    entityId: id,
    action: approved ? "approved" : "unapproved",
    summary: approved ? "approved the risk checklist" : "withdrew risk approval",
  });
  if (data?.event_id) {
    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      entityType: "event",
      entityId: String(data.event_id),
      action: approved ? "risk_approved" : "risk_unapproved",
      summary: approved ? "approved the event's risk checklist" : "withdrew the event's risk approval",
    });
    await supabase
      .from("events")
      .update({ risk_approved: Boolean(approved), risk_approved_by: approved ? user.id : null })
      .eq("id", data.event_id)
      .eq("org_id", orgId);
  }

  return NextResponse.json(data);
}
