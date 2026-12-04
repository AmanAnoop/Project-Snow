import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { can, type RoleName } from "@/lib/permissions";
import { tagsWithType } from "@/lib/task-config";
import { insertTaskRow } from "@/lib/tasks-db";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data: membership } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();

  const officerRoles = ["owner", "president", "treasurer", "vice_president", "advisor"];
  if (!membership || !officerRoles.includes(String(membership.role))) {
    return NextResponse.json({ error: "Treasurer or president access required" }, { status: 403 });
  }

  const { data, error } = await supabase
    .from("hardship_requests")
    .select("*, member_profiles(full_name, email)")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const enriched = await Promise.all(
    (data ?? []).map(async (row) => {
      const mp = row.member_profiles as { full_name?: string; email?: string } | null;
      if (mp?.full_name) return row;
      if (row.submitter_name) {
        return {
          ...row,
          member_profiles: { full_name: String(row.submitter_name), email: mp?.email ?? "" },
        };
      }
      if (row.user_id) {
        const { data: prof } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", row.user_id)
          .maybeSingle();
        if (prof?.full_name) {
          return {
            ...row,
            member_profiles: { full_name: prof.full_name, email: mp?.email ?? "" },
          };
        }
      }
      return row;
    }),
  );

  return NextResponse.json(enriched);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const {
    orgId,
    requestedAmount,
    arrangement,
    reason,
    additionalContext,
    planInstallments,
  } = body;

  if (!orgId || !reason) {
    return NextResponse.json({ error: "orgId and reason required" }, { status: 400 });
  }

  const { data: profile } = await supabase
    .from("member_profiles")
    .select("id, full_name")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .maybeSingle();

  const memberName = profile?.full_name ?? "Member";

  const { data: requestRow, error } = await supabase
    .from("hardship_requests")
    .insert({
      org_id: orgId,
      member_id: profile?.id ?? null,
      user_id: user.id,
      submitter_name: memberName,
      requested_amount: requestedAmount != null ? Number(requestedAmount) : null,
      arrangement: arrangement ?? "waiver",
      reason,
      additional_context: additionalContext || null,
      plan_installments: planInstallments != null ? Number(planInstallments) : null,
      status: "pending",
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await insertTaskRow(supabase, {
    org_id: orgId,
    created_by: user.id,
    // Tasks are readable by the whole chapter, so the task carries no name,
    // amount or reason. Finance officers open the request itself.
    title: "Review a dues assistance request",
    description: "A member asked for help with dues. Open Payments → Hardship requests to review it.",
    priority: "high",
    status: "todo",
    tags: tagsWithType(["hardship", "dues", "treasurer"], "financial"),
  });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "hardship_request_submitted",
    resource_type: "hardship_requests",
    resource_id: requestRow.id,
    // The reason is private to the finance officers; it stays in hardship_requests.
    metadata: { arrangement },
  });

  return NextResponse.json(requestRow, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, status, approvedAmount, paymentId } = await request.json();
  if (!id || !orgId || !["approved", "denied"].includes(status)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from("org_members")
    .select("role")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .single();

  const role = String(membership?.role ?? "general_member") as RoleName;
  if (!can(role, "manage_payments")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: existing } = await supabase
    .from("hardship_requests")
    .select("*, member_id")
    .eq("id", id)
    .eq("org_id", orgId)
    .single();

  const { data, error } = await supabase
    .from("hardship_requests")
    .update({
      status,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
      approved_amount: status === "approved" && approvedAmount != null ? Number(approvedAmount) : null,
    })
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // An approved amount changes exactly one charge: the one named in the
  // request, or the member's only open charge. With several open charges and
  // none named, nothing is changed and the treasurer adjusts the right one.
  let adjustedPaymentId: string | null = null;
  let adjustmentNote: string | null = null;
  if (status === "approved" && existing?.member_id && approvedAmount != null) {
    const newAmount = Math.max(0, Number(approvedAmount));
    const { data: memberPayments } = await supabase
      .from("payments")
      .select("id, amount, paid_amount, notes")
      .eq("org_id", orgId)
      .eq("member_id", existing.member_id)
      .in("status", ["pending", "overdue", "partial"]);

    const open = memberPayments ?? [];
    const target = paymentId
      ? open.find((p) => p.id === paymentId)
      : open.length === 1 ? open[0] : undefined;

    if (target) {
      const paid = Number(target.paid_amount ?? 0);
      const adjusted = Math.max(paid, newAmount);
      const original = Number(target.amount);
      const note = `Hardship adjustment: was $${original.toFixed(2)}`;
      const { error: adjustErr } = await supabase
        .from("payments")
        .update({
          amount: adjusted,
          notes: target.notes ? `${target.notes}\n${note}` : note,
          ...(adjusted <= paid ? { status: "paid", paid_at: new Date().toISOString() } : {}),
        })
        .eq("id", target.id);
      if (adjustErr) return NextResponse.json({ error: adjustErr.message }, { status: 500 });
      adjustedPaymentId = String(target.id);
    } else if (open.length > 1) {
      adjustmentNote = "This member has more than one open charge, so no amount was changed. Adjust the right charge in Payments.";
    }
  }

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: `hardship_${status}`,
    resource_type: "hardship_requests",
    resource_id: id,
  });

  if (status === "approved") {
    void triggerBudgetSyncForOrg(orgId, user.id);
  }

  return NextResponse.json({ success: true, request: data, adjustedPaymentId, adjustmentNote });
}
