import type { Installment } from "@/lib/payment-plan";

/** Add this to a payment_plans select to read the plan's installments (migration 361). */
export const INSTALLMENTS = "payment_plan_installments(installment, due_date, amount, status)";

export interface InstallmentRow {
  installment: number;
  due_date: string | null;
  amount: number | string;
  status: string;
}

/** A plan's installments in order, in the shape the screens already use. The database gives them in any order. */
export function installmentsOf(plan: { payment_plan_installments?: InstallmentRow[] | null }) {
  return [...(plan.payment_plan_installments ?? [])]
    .sort((a, b) => a.installment - b.installment)
    .map((i) => ({ installment: i.installment, due_date: i.due_date, amount: Number(i.amount), status: i.status as Installment["status"] | "paid" }));
}
