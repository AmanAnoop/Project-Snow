import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { createClient } from "@/lib/supabase/server";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { can, type RoleName } from "@/lib/permissions";
import { createNotification } from "@/lib/notifications";
import {
  approve,
  budgetLineAllowed,
  markPaid,
  PRESIDENT_APPROVAL_ROLES,
  sendBack,
  type ApprovalStep,
} from "@/lib/reimbursement-routing";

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

type Row = Record<string, unknown>;

/** Who approved (names) and which budget line, for showing on each row. */
async function decorate(supabase: Awaited<ReturnType<typeof createClient>>, rows: Row[]): Promise<Row[]> {
  const userIds = [...new Set(rows.flatMap((r) => [r.treasurer_approved_by, r.president_approved_by, r.reviewed_by])
    .filter((v): v is string => typeof v === "string" && v.length > 0))];
  const lineIds = [...new Set(rows.map((r) => r.budget_line_id).filter((v): v is string => typeof v === "string"))];
  const [profilesRes, linesRes] = await Promise.all([
    userIds.length
      ? supabase.from("profiles").select("id, full_name").in("id", userIds)
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string | null }> }),
    lineIds.length
      ? supabase.from("budget_lines").select("id, category, budgets(label, event_id)").in("id", lineIds)
      : Promise.resolve({ data: [] as Array<{ id: string; category: string; budgets: unknown }> }),
  ]);
  const names = new Map((profilesRes.data ?? []).map((p) => [String(p.id), p.full_name ?? null]));
  const lines = new Map((linesRes.data ?? []).map((l) => {
    const b = (Array.isArray(l.budgets) ? l.budgets[0] : l.budgets) as { label?: string; event_id?: string | null } | null;
    return [String(l.id), { id: String(l.id), category: String(l.category), budget_label: b?.label ?? null, is_event_budget: Boolean(b?.event_id) }];
  }));
  return rows.map((r) => ({
    ...r,
    treasurer_approved_by_name: r.treasurer_approved_by ? names.get(String(r.treasurer_approved_by)) ?? null : null,
    president_approved_by_name: r.president_approved_by ? names.get(String(r.president_approved_by)) ?? null : null,
    budget_line: r.budget_line_id ? lines.get(String(r.budget_line_id)) ?? null : null,
  }));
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
    return NextResponse.json(await decorate(supabase, (own ?? []) as Row[]));
  }

  const { data, error } = await supabase
    .from("reimbursements")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(await decorate(supabase, (data ?? []) as Row[]));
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

  // An expense line of the event's budget or of the chapter budget.
  let lineId: string | null = null;
  if (budgetLineId) {
    const line = await loadBudgetLine(supabase, String(budgetLineId));
    if (!line || !budgetLineAllowed(line, { orgId: String(orgId), eventId: eventId || null })) {
      return NextResponse.json({ error: "Pick an expense line from this event's budget or the chapter budget." }, { status: 400 });
    }
    lineId = String(budgetLineId);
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

type PatchBody = {
  id?: string;
  action?: "approve" | "pay" | "needs_info" | "reject" | "set_budget_line" | "attach_receipt" | "resubmit";
  step?: ApprovalStep;
  reason?: string;
  budgetLineId?: string | null;
  receiptUrl?: string | null;
  // Older callers.
  status?: string;
  rejectionReason?: string;
  approvalType?: ApprovalStep;
};

function actionFromBody(body: PatchBody): PatchBody["action"] | null {
  if (body.action) return body.action;
  if (body.approvalType) return "approve";
  if (body.status === "paid") return "pay";
  if (body.status === "rejected") return "reject";
  if (body.status === "needs_info") return "needs_info";
  if (body.status === "approved") return "approve";
  return null;
}

/** Postgres errors raised by migration 087's trigger carry a readable message. */
function dbError(message: string, code?: string) {
  const readable = code === "23514" || code === "42501" || code === "P0001";
  return NextResponse.json(
    { error: readable ? message : "Couldn't update the request. Try again." },
    { status: code === "42501" ? 403 : readable ? 409 : 500 },
  );
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as PatchBody;
  const id = body.id;
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });
  const action = actionFromBody(body);
  if (!action) return NextResponse.json({ error: "No valid updates" }, { status: 400 });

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
  const isRequester = String(existing.submitted_by) === user.id;
  const actor = { userId: user.id, role };

  let updates: Record<string, unknown> = {};
  let message = "Request updated";

  if (action === "attach_receipt" || action === "resubmit") {
    if (!isRequester) return NextResponse.json({ error: "Only the requester can change their request." }, { status: 403 });
    if (!["submitted", "needs_info"].includes(String(existing.status))) {
      return NextResponse.json({ error: "This request can no longer be changed." }, { status: 409 });
    }
    if (action === "attach_receipt") {
      const url = typeof body.receiptUrl === "string" ? body.receiptUrl.trim() : "";
      if (!url) return NextResponse.json({ error: "Upload a receipt first." }, { status: 400 });
      updates.receipt_url = url;
      message = "Receipt added";
    }
    if (action === "resubmit" || existing.status === "needs_info") {
      updates.status = "submitted";
      message = action === "resubmit" ? "Sent back for approval" : "Receipt added and sent back for approval";
    }
  } else {
    if (!canReviewReimbursements(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    if (action === "set_budget_line") {
      if (existing.status === "paid") {
        return NextResponse.json({ error: "The budget line can't change after the request is paid." }, { status: 409 });
      }
      let lineId: string | null = null;
      if (body.budgetLineId) {
        const line = await loadBudgetLine(supabase, body.budgetLineId);
        if (!line || !budgetLineAllowed(line, { orgId, eventId: (existing.event_id as string | null) ?? null })) {
          return NextResponse.json(
            { error: "Pick an expense line from this event's budget or the chapter budget." },
            { status: 400 },
          );
        }
        lineId = body.budgetLineId;
      }
      updates = { budget_line_id: lineId };
      message = lineId ? "Budget line updated" : "Budget line removed";
    } else {
      const result =
        action === "approve"
          ? approve(existing, body.step ?? body.approvalType ?? "treasurer", actor)
          : action === "pay"
            ? markPaid(existing, actor)
            : sendBack(existing, action === "reject" ? "rejected" : "needs_info",
                body.reason ?? body.rejectionReason ?? (action === "needs_info" ? "More information needed" : null));
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      updates = result.updates;
      message = result.message;
    }
  }

  const { data, error } = await supabase
    .from("reimbursements")
    .update(updates)
    .eq("id", id)
    .select()
    .single();

  if (error) return dbError(error.message, error.code);

  const newStatus = String(data.status);
  const step = action === "approve" ? (body.step ?? body.approvalType ?? "treasurer") : null;
  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: step ? `reimbursement_${step}_approved` : `reimbursement_${action}`,
    resource_type: "reimbursements",
    resource_id: id,
    metadata: { action, step, status: newStatus },
  });

  await logActivity(supabase, {
    orgId,
    actorId: user.id,
    entityType: "reimbursement",
    entityId: id,
    action: step ? `${step}_approved` : action,
    summary: step
      ? `gave ${step} approval${newStatus === "approved" ? " (approved)" : ""}`
      : action === "pay" ? "marked it paid"
      : action === "reject" ? "rejected it"
      : action === "needs_info" ? "asked for more information"
      : action === "set_budget_line" ? (data.budget_line_id ? "changed the budget line" : "removed the budget line")
      : action === "attach_receipt" ? "attached a receipt"
      : "resubmitted it",
  });

  // A large request after the treasurer step: tell the president(s).
  if (step === "treasurer" && newStatus === "submitted" && !data.president_approved_at) {
    const { data: execs } = await supabase
      .from("org_members")
      .select("user_id")
      .eq("org_id", orgId)
      .in("role", [...PRESIDENT_APPROVAL_ROLES])
      .not("status", "in", "(removed,pending_invite)");
    for (const e of execs ?? []) {
      const uid = String(e.user_id);
      if (!uid || uid === user.id || uid === String(data.submitted_by)) continue;
      await createNotification(supabase, {
        userId: uid,
        orgId,
        type: "reimbursement_status",
        title: "Reimbursement needs president approval",
        body: `$${Number(data.amount).toFixed(2)}: ${String(data.description).slice(0, 80)}`,
        link: "/reimbursements",
      });
    }
  }

  if (newStatus === "paid" || newStatus === "approved" || action === "set_budget_line") {
    void triggerBudgetSyncForOrg(orgId, user.id, { eventId: (data.event_id as string | null) ?? null });
  }

  return NextResponse.json({ ...data, message });
}

async function loadBudgetLine(supabase: Awaited<ReturnType<typeof createClient>>, lineId: string) {
  const { data: line } = await supabase
    .from("budget_lines")
    .select("id, type, budgets!inner(org_id, event_id)")
    .eq("id", lineId)
    .maybeSingle();
  if (!line) return null;
  const b = (Array.isArray(line.budgets) ? line.budgets[0] : line.budgets) as { org_id: string; event_id: string | null } | undefined;
  if (!b) return null;
  return { orgId: String(b.org_id), budgetEventId: b.event_id ?? null, type: String(line.type) };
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
