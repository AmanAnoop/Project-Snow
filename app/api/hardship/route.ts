import { NextResponse } from "next/server";
import { todayInZone } from "@/lib/datetime";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { createClient } from "@/lib/supabase/server";
import { getMemberRole, requirePermission } from "@/lib/api-org-role";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { createNotification } from "@/lib/notifications";
import { dbError, logError } from "@/lib/api/errors";
import { buildInstallmentSchedule, clampInstallments } from "@/lib/payment-plan";

/** Who may see and decide hardship requests (besides the requester). Matches the RLS in migration 075. */
const HARDSHIP_REVIEWER_ROLES = ["owner", "president", "treasurer"];

/** The finance permission, and one of the roles above: the vice president has only the first. */
async function requireHardshipReviewer(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, orgId: string) {
  const denied = await requirePermission(supabase, orgId, "manage_payments");
  if (denied) return denied;
  const role = await getMemberRole(supabase, userId, orgId);
  if (role && HARDSHIP_REVIEWER_ROLES.includes(role)) return null;
  return NextResponse.json({ error: "Treasurer or president access required" }, { status: 403 });
}

async function notifyHardshipReviewers(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  requestId: string,
) {
  const { data: reviewers } = await supabase
    .from("org_members")
    .select("user_id")
    .eq("org_id", orgId)
    .in("role", HARDSHIP_REVIEWER_ROLES)
    .neq("status", "removed");
  const userIds = [...new Set((reviewers ?? []).map((r) => r.user_id).filter(Boolean) as string[])];
  await Promise.all(
    userIds.map((userId) =>
      createNotification(supabase, {
        userId,
        orgId,
        type: "hardship_request",
        title: "New dues assistance request",
        body: "Open Payments → Hardship requests to review it.",
        link: `/payments/hardship?request=${requestId}`,
      }),
    ),
  );
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const denied = await requireHardshipReviewer(supabase, user.id, orgId);
  if (denied) return denied;

  const { data, error } = await supabase
    .from("hardship_requests")
    .select("*, member_profiles(full_name, email)")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false });

  if (error) return dbError(error, { where: "hardship.GET" });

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

  if (error) return dbError(error, { where: "hardship.POST" });

  // No task is created: tasks are visible to the whole chapter. The request
  // shows up for the treasurer and president under Payments → Hardship, and
  // they get a private notification.
  await notifyHardshipReviewers(supabase, orgId, requestRow.id);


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

  const denied = await requireHardshipReviewer(supabase, user.id, String(orgId));
  if (denied) return denied;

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

  if (error) return dbError(error, { where: "hardship.PATCH" });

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
      if (adjustErr) return dbError(adjustErr, { where: "hardship.PATCH" });
      adjustedPaymentId = String(target.id);
    } else if (open.length > 1) {
      adjustmentNote = "This member has more than one open charge, so no amount was changed. Adjust the right charge in Payments.";
    }
  }

  // An approved payment-plan request becomes a real plan on the member's
  // open charge (the one named, or their only one).
  let paymentPlanId: string | null = null;
  if (status === "approved" && existing?.arrangement === "payment_plan" && existing.member_id) {
    const { data: openCharges } = await supabase
      .from("payments")
      .select("id, amount, paid_amount, due_date")
      .eq("org_id", orgId)
      .eq("member_id", existing.member_id)
      .in("status", ["pending", "overdue", "partial"]);
    const open = openCharges ?? [];
    const charge = paymentId ? open.find((p) => p.id === (adjustedPaymentId ?? paymentId)) : open.length === 1 ? open[0] : undefined;
    if (charge) {
      const remaining = Math.max(0, Number(charge.amount) - Number(charge.paid_amount ?? 0));
      if (remaining > 0) {
        const schedule = buildInstallmentSchedule(
          remaining,
          clampInstallments(existing.plan_installments ?? 3),
          charge.due_date ? String(charge.due_date).slice(0, 10) : todayInZone(await loadOrgTimeZone(supabase, orgId)),
        );
        const { data: plan, error: planErr } = await supabase
          .from("payment_plans")
          .insert({ payment_id: charge.id, installments: schedule.length, installment_amount: schedule[0].amount, schedule })
          .select("id")
          .single();
        if (planErr) {
          logError("hardship.PATCH.plan", planErr);
          adjustmentNote = "Approved, but the payment plan couldn't be created. Add it from the charge on Dues.";
        }
        paymentPlanId = (plan?.id as string | undefined) ?? null;
      }
    } else if (open.length > 1) {
      adjustmentNote = "Approved. This member has more than one open charge, so set up the plan on the right charge in Payments.";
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

  // Only the requester hears the decision, privately.
  if (existing?.user_id) {
    await createNotification(supabase, {
      userId: String(existing.user_id),
      orgId,
      type: "hardship_decision",
      title: status === "approved" ? "Your dues assistance request was approved" : "Your dues assistance request was reviewed",
      body: status === "approved"
        ? paymentPlanId ? "A payment plan is set up on your dues. Open Payments to see the schedule." : "Open Payments to see your updated dues."
        : "The treasurer couldn't approve it as requested. Reach out to them to talk it through.",
      link: "/payments",
    });
  }

  return NextResponse.json({ success: true, request: data, adjustedPaymentId, adjustmentNote, paymentPlanId });
}
