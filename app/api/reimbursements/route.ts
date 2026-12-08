import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { createClient } from "@/lib/supabase/server";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { can, type RoleName } from "@/lib/permissions";
import {
  buildReimbursementUpdates,
  type ReimbursementApprovalInput,
} from "@/lib/reimbursement-approval";
import { EXECUTIVE_APPROVAL_ROLES } from "@/lib/finance-access";

async function membershipForOrg(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, orgId: string) {
  const { data } = await supabase
    .from("org_members")
    .select("role")
    .eq("user_id", userId)
    .eq("org_id", orgId)
    .neq("status", "removed")
    .maybeSingle();
  return String(data?.role ?? "general_member") as RoleName;
}

function canReviewReimbursements(role: RoleName): boolean {
  return can(role, "manage_payments") || can(role, "manage_budget");
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const role = await membershipForOrg(supabase, user.id, orgId);
  if (!can(role, "view_payments") && !can(role, "manage_payments") && !can(role, "manage_budget")) {
    const { data: own } = await supabase
      .from("reimbursements")
      .select("*")
      .eq("org_id", orgId)
      .eq("submitted_by", user.id)
      .order("created_at", { ascending: false });
    return NextResponse.json(own ?? []);
  }

  const { data, error } = await supabase
    .from("reimbursements")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, amount, category, description, eventId, receiptUrl, budgetLineId } = body;
  if (!orgId || amount == null || !category || !description) {
    return NextResponse.json({ error: "orgId, amount, category, and description required" }, { status: 400 });
  }

  const role = await membershipForOrg(supabase, user.id, orgId);
  if (!can(role, "view_roster")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();

  // A budget line must belong to this chapter (and to the event's budget when an event is set).
  let lineId: string | null = null;
  if (budgetLineId) {
    const { data: line } = await supabase
      .from("budget_lines")
      .select("id, budgets!inner(org_id, event_id)")
      .eq("id", budgetLineId)
      .maybeSingle();
    const b = line ? (Array.isArray(line.budgets) ? line.budgets[0] : line.budgets) as { org_id: string; event_id: string | null } : null;
    if (!b || b.org_id !== orgId || (eventId && b.event_id && b.event_id !== eventId)) {
      return NextResponse.json({ error: "That budget line isn't part of this chapter's budget" }, { status: 400 });
    }
    lineId = String(line!.id);
  }

  const { data, error } = await supabase.from("reimbursements").insert({
    org_id: orgId,
    submitted_by: user.id,
    submitted_by_name: profile?.full_name ?? null,
    event_id: eventId || null,
    budget_line_id: lineId,
    amount: parseFloat(String(amount)),
    category,
    description,
    receipt_url: receiptUrl || null,
    status: "submitted",
  }).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "reimbursement_submitted",
    resource_type: "reimbursements",
    resource_id: data.id,
    metadata: { amount, category },
  });

  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { id, status, rejectionReason, approvalType } = body as {
    id: string;
    status?: string;
    rejectionReason?: string;
    approvalType?: "treasurer" | "president";
  };

  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const { data: existing, error: fetchErr } = await supabase
    .from("reimbursements")
    .select("*")
    .eq("id", id)
    .single();

  if (fetchErr || !existing) {
    return NextResponse.json({ error: "Reimbursement not found" }, { status: 404 });
  }

  const orgId = String(existing.org_id);
  const role = await membershipForOrg(supabase, user.id, orgId);

  if (String(existing.submitted_by) === user.id && !approvalType && !status) {
    return NextResponse.json({ error: "No updates provided" }, { status: 400 });
  }

  const isOfficerAction = Boolean(approvalType || (status && status !== "submitted"));
  if (isOfficerAction && !canReviewReimbursements(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (approvalType === "president" && !EXECUTIVE_APPROVAL_ROLES.includes(role)) {
    return NextResponse.json({ error: "Executive approval requires president, VP, or owner role" }, { status: 403 });
  }

  const input: ReimbursementApprovalInput = { status, rejectionReason, approvalType };
  const { updates, toastMessage } = buildReimbursementUpdates(existing, input, user.id);

  if (!Object.keys(updates).length) {
    return NextResponse.json({ error: "No valid updates" }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("reimbursements")
    .update(updates)
    .eq("id", id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const newStatus = String(data.status);
  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: approvalType
      ? `reimbursement_${approvalType}_approved`
      : `reimbursement_${newStatus}`,
    resource_type: "reimbursements",
    resource_id: id,
    metadata: { approvalType, status: newStatus },
  });

  await logActivity(supabase, {
    orgId,
    actorId: user.id,
    entityType: "reimbursement",
    entityId: id,
    action: approvalType ? `${approvalType}_approved` : newStatus.replace(/[^a-z_]/g, "_"),
    summary: approvalType
      ? `gave ${approvalType} approval`
      : newStatus === "paid" ? "marked it paid"
      : newStatus === "rejected" ? "rejected it"
      : `set it to ${newStatus.replace(/_/g, " ")}`,
  });

  if (newStatus === "paid" || newStatus === "approved") {
    void triggerBudgetSyncForOrg(orgId, user.id, { eventId: (data.event_id as string | null) ?? null });
  }

  return NextResponse.json({ ...data, message: toastMessage });
}

export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  const orgId = searchParams.get("org_id");
  if (!id || !orgId) return NextResponse.json({ error: "id and org_id required" }, { status: 400 });

  const role = await membershipForOrg(supabase, user.id, orgId);
  if (!canReviewReimbursements(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: existing } = await supabase
    .from("reimbursements")
    .select("id, org_id, status")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!existing) return NextResponse.json({ error: "Reimbursement not found" }, { status: 404 });

  const { error } = await supabase.from("reimbursements").delete().eq("id", id).eq("org_id", orgId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "reimbursement_deleted",
    resource_type: "reimbursements",
    resource_id: id,
    metadata: { status: existing.status },
  });

  void triggerBudgetSyncForOrg(orgId, user.id);
  return NextResponse.json({ success: true });
}
