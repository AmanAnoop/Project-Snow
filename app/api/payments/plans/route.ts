import { NextResponse } from "next/server";
import { todayInZone } from "@/lib/datetime";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { buildInstallmentSchedule, clampInstallments } from "@/lib/payment-plan";
import { INSTALLMENTS, installmentsOf, type InstallmentRow } from "@/lib/payments/installments";
import { fetchAllRows } from "@/lib/supabase/paging";

interface PlanRow {
  id: string;
  created_at: string;
  payment_plan_installments: InstallmentRow[];
}

export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
  const { data, error } = await fetchAllRows<PlanRow>(() => supabase.from("payment_plans")
    .select(`id, payment_id, installments, installment_amount, created_at, ${INSTALLMENTS}, payments!inner(id, org_id, member_id, amount, paid_amount, status, due_date, member_profiles(full_name, email))`)
    .eq("payments.org_id", orgId));
  if (error) throw error;
  return NextResponse.json(data
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(({ payment_plan_installments, ...plan }) => ({ ...plan, schedule: installmentsOf({ payment_plan_installments }) })));
});

export const POST = orgRoute(
  {
    body: z.object({ paymentId: uuid, installments: z.coerce.number().int().min(1).max(60) }),
    authorize: requires("manage_payments"),
    resolveOrgId: async ({ supabase, body }) => {
      const { data, error } = await supabase.from("payments").select("org_id").eq("id", body.paymentId).maybeSingle();
      if (error) throw error;
      return data?.org_id as string | undefined;
    },
  },
  async ({ supabase, user, orgId, body }) => {
    const { data: payment, error: readError } = await supabase.from("payments")
      .select("id, amount, paid_amount, status, due_date").eq("id", body.paymentId).eq("org_id", orgId).maybeSingle();
    if (readError) throw readError;
    if (!payment) return jsonError("We couldn't find that charge.", 404);
    const remaining = Number(payment.amount) - Number(payment.paid_amount);
    if (payment.status === "paid" || remaining <= 0) return jsonError("This charge is already paid.", 400);

    const schedule = buildInstallmentSchedule(
      remaining,
      clampInstallments(body.installments),
      payment.due_date ? String(payment.due_date).slice(0, 10) : todayInZone(await loadOrgTimeZone(supabase, orgId)),
    );
    const { data, error } = await supabase.from("payment_plans").insert({
      payment_id: payment.id,
      installments: schedule.length,
      installment_amount: schedule[0]?.amount ?? 0,
      schedule,
    }).select().single();
    if (error) throw error;

    const logged = await supabase.from("audit_logs").insert({
      org_id: orgId, actor_id: user.id, action: "payment_plan_created", resource_type: "payment_plans", resource_id: data.id,
      metadata: { payment_id: payment.id, installments: schedule.length },
    });
    if (logged.error) throw logged.error;
    return NextResponse.json(data, { status: 201 });
  },
);
