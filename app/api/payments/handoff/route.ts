import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { PENDING_REIMBURSEMENT_STATUSES } from "@/lib/metrics/org";
import { INSTALLMENTS, installmentsOf, type InstallmentRow } from "@/lib/payments/installments";
import { fetchAllRows } from "@/lib/supabase/paging";

interface PlanRow {
  id: string;
  installments: number;
  payment_plan_installments: InstallmentRow[];
  payments: { member_id: string | null; amount: number; paid_amount: number; status: string };
}

/** Everything the next treasurer needs, in one read. */
export const GET = orgRoute({ query: z.object({ org_id: uuid }), authorize: requires("manage_payments") }, async ({ supabase, orgId }) => {
  const [snapshot, members, plans, reimbursements, recurring, bank] = await Promise.all([
    loadFinanceSnapshot(supabase, orgId),
    fetchAllRows<{ id: string; full_name: string; email: string | null }>(() =>
      supabase.from("member_profiles").select("id, full_name, email").eq("org_id", orgId)),
    fetchAllRows<{ id: string }>(() =>
      supabase.from("payment_plans").select(`id, installments, ${INSTALLMENTS}, payments!inner(org_id, member_id, amount, paid_amount, status)`).eq("payments.org_id", orgId)),
    fetchAllRows<{ id: string; description: string; amount: number; status: string; submitted_by_name: string | null; created_at: string }>(() =>
      supabase.from("reimbursements").select("id, description, amount, status, submitted_by_name, created_at").eq("org_id", orgId).in("status", [...PENDING_REIMBURSEMENT_STATUSES, "approved"])),
    fetchAllRows<{ id: string; title: string; amount: number; recurring_interval: string | null }>(() =>
      supabase.from("payment_items").select("id, title, amount, recurring_interval").eq("org_id", orgId).eq("recurring", true)),
    fetchAllRows<{ id: string; amount_cents: number }>(() =>
      supabase.from("payment_checkouts").select("id, amount_cents").eq("org_id", orgId).eq("status", "processing")),
  ]);
  for (const part of [members, plans, reimbursements, recurring, bank]) if (part.error) throw part.error;

  const names = new Map((members.data ?? []).map((m) => [m.id, m.full_name]));
  const nameOf = (id: string | null) => (id && names.get(id)) || "Former member";
  return NextResponse.json({
    summary: snapshot.summary,
    balances: snapshot.members.filter((m) => m.outstanding > 0).sort((a, b) => b.outstanding - a.outstanding)
      .map((m) => ({ memberId: m.memberId, name: nameOf(m.memberId), outstanding: m.outstanding, overdue: m.overdueAmount, nextDueDate: m.nextDueDate })),
    plans: ((plans.data ?? []) as unknown as PlanRow[]).filter((p) => !["paid", "waived", "refunded", "cancelled"].includes(p.payments.status))
      .map((p) => ({ id: p.id, name: nameOf(p.payments.member_id), installments: p.installments, left: Math.max(0, Number(p.payments.amount) - Number(p.payments.paid_amount)), lastDueDate: installmentsOf(p).at(-1)?.due_date ?? null })),
    reimbursements: (reimbursements.data ?? []).map((r) => ({ id: r.id, title: r.description, name: r.submitted_by_name ?? "Former member", amount: Number(r.amount), status: r.status, createdAt: r.created_at })),
    recurring: (recurring.data ?? []).map((r) => ({ id: r.id, title: r.title, amount: Number(r.amount), interval: r.recurring_interval })),
    bankPayments: { count: (bank.data ?? []).length, amount: (bank.data ?? []).reduce((s, b) => s + b.amount_cents, 0) / 100 },
  });
});
