import { NextResponse } from "next/server";
import { logActivity } from "@/lib/activity";
import { createClient } from "@/lib/supabase/server";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { getMemberRole, requirePermission } from "@/lib/api-org-role";
import { requireAnyPermission } from "@/lib/finance-permissions";
import type { Permission } from "@/lib/permissions";
import { createNotification } from "@/lib/notifications";
import { dbError as readError } from "@/lib/api/errors";
import { uuid } from "@/lib/api/org-route";
import { receiptPathInOrg } from "@/lib/receipt-access";
import { fetchAllRows } from "@/lib/supabase/paging";
import {
  approve,
  budgetLineAllowed,
  markPaid,
  PRESIDENT_APPROVAL_ROLES,
  sendBack,
  type ApprovalStep,
} from "@/lib/reimbursement-routing";

/** Who may approve, pay, send back or delete requests. The approval steps ask for more. */
const REVIEW: Permission[] = ["manage_payments", "manage_budget"];

type Row = Record<string, unknown>;
const newestFirst = (rows: Row[]) => rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
const BAD_RECEIPT = "That receipt could not be used. Upload the file again.";
const NOT_SENT = "The request wasn't sent. Try again.";

/**
 * The request already saved with this key, answered as if it had just been
 * sent. If it was changed between tries, the first one stands and the person
 * is told, so nothing they typed is dropped without a word.
 */
async function alreadySent(supabase: Awaited<ReturnType<typeof createClient>>, wanted: Row): Promise<Response | null> {
  const { data, error } = await supabase.from("reimbursements").select("*")
    .eq("org_id", wanted.org_id).eq("submitted_by", wanted.submitted_by).eq("client_key", wanted.client_key).maybeSingle();
  if (error) return readError(error, { where: "POST /api/reimbursements", fallback: NOT_SENT });
  if (!data) return null;
  const same = Number(data.amount).toFixed(2) === Number(wanted.amount).toFixed(2)
    && ["category", "description", "event_id", "budget_line_id"].every((field) => (data[field] ?? null) === (wanted[field] ?? null))
    // A retry may upload the same receipt to a new place, so only a missing one counts as different.
    && (!wanted.receipt_url || Boolean(data.receipt_url));
  if (same) return NextResponse.json(data, { status: 200 });
  return NextResponse.json({
    error: `This was already sent for $${Number(data.amount).toFixed(2)}, before your last change. Check it in your requests.`,
  }, { status: 409 });
}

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

  const denied = await requireAnyPermission(supabase, orgId, "view_payments", ...REVIEW);
  if (denied && denied.status !== 403) return denied;
  if (denied) {
    const own = await fetchAllRows<Row>(() => supabase.from("reimbursements").select("*").eq("org_id", orgId).eq("submitted_by", user.id));
    if (own.error) return readError(own.error, { where: "GET /api/reimbursements" });
    return NextResponse.json(await decorate(supabase, newestFirst(own.data)));
  }

  const all = await fetchAllRows<Row>(() => supabase.from("reimbursements").select("*").eq("org_id", orgId));
  if (all.error) return readError(all.error, { where: "GET /api/reimbursements" });
  return NextResponse.json(await decorate(supabase, newestFirst(all.data)));
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId, amount, category, description, eventId, receiptUrl, budgetLineId } = body;
  // The same on every try of one request. Older screens don't send it.
  const key = body.client_key == null ? null : uuid.safeParse(body.client_key);
  if (key && !key.success) return NextResponse.json({ error: NOT_SENT }, { status: 400 });
  if (!orgId || amount == null || !category || !description) {
    return NextResponse.json({ error: "orgId, amount, category, and description required" }, { status: 400 });
  }

  const denied = await requirePermission(supabase, String(orgId), "view_roster");
  if (denied) return denied;

  const receiptPath = receiptUrl ? receiptPathInOrg(String(orgId), receiptUrl) : null;
  if (receiptUrl && !receiptPath) return NextResponse.json({ error: BAD_RECEIPT }, { status: 400 });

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

  const newRequest = {
    org_id: orgId,
    submitted_by: user.id,
    submitted_by_name: profile?.full_name ?? null,
    event_id: eventId || null,
    budget_line_id: lineId,
    amount: parseFloat(String(amount)),
    category,
    description,
    receipt_url: receiptPath,
    status: "submitted",
    ...(key ? { client_key: key.data } : {}),
  };
  const { data, error } = await supabase.from("reimbursements").insert(newRequest).select().single();

  if (error) {
    // The database keeps one request per key (migration 301), so an earlier try got there first.
    const sent = key && error.code === "23505" ? await alreadySent(supabase, newRequest) : null;
    return sent ?? readError(error, { where: "POST /api/reimbursements", fallback: NOT_SENT });
  }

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
  const isRequester = String(existing.submitted_by) === user.id;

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
      const path = receiptPathInOrg(orgId, url);
      if (!path) return NextResponse.json({ error: BAD_RECEIPT }, { status: 400 });
      updates.receipt_url = path;
      message = "Receipt added";
    }
    if (action === "resubmit" || existing.status === "needs_info") {
      updates.status = "submitted";
      message = action === "resubmit" ? "Sent back for approval" : "Receipt added and sent back for approval";
    }
  } else {
    const denied = await requireAnyPermission(supabase, orgId, ...REVIEW);
    if (denied) return denied;
    // The treasurer and president steps go by role, so two people still sign.
    const actor = { userId: user.id, role: (await getMemberRole(supabase, user.id, orgId)) ?? "general_member" };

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

  const denied = await requireAnyPermission(supabase, orgId, ...REVIEW);
  if (denied) return denied;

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
