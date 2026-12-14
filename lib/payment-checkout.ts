import type { SupabaseClient } from "@supabase/supabase-js";

export interface PaymentCheckoutRow {
  id: string;
  org_id: string;
  amount: number;
  paid_amount: number;
  status: string;
  due_date: string | null;
  late_fee: number;
  payment_items?: { title: string } | { title: string }[] | null;
  member_profiles?: { full_name: string; email: string } | { full_name: string; email: string }[] | null;
  organizations?: { name: string } | { name: string }[] | null;
}

export function paymentItemTitle(row: PaymentCheckoutRow): string {
  const item = row.payment_items;
  if (!item) return "Chapter payment";
  if (Array.isArray(item)) return item[0]?.title ?? "Chapter payment";
  return item.title ?? "Chapter payment";
}

export function orgNameFromPayment(row: PaymentCheckoutRow): string {
  const org = row.organizations;
  if (!org) return "Chapter";
  if (Array.isArray(org)) return org[0]?.name ?? "Chapter";
  return org.name ?? "Chapter";
}

export function memberEmailFromPayment(row: PaymentCheckoutRow): string | undefined {
  const mp = row.member_profiles;
  if (!mp) return undefined;
  if (Array.isArray(mp)) return mp[0]?.email;
  return mp.email;
}

/** Today's calendar date (YYYY-MM-DD) in Pacific time. */
export function pacificToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(now);
}

/**
 * A charge is past due once its due date has ended everywhere in the
 * continental US. Compared as calendar dates in Pacific time, so nobody is
 * charged a late fee on the evening before or on the due date itself.
 */
export function isPastDue(dueDate: string | null | undefined, now: Date = new Date()): boolean {
  if (!dueDate) return false;
  const due = String(dueDate).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return false;
  return pacificToday(now) > due;
}

/** Late fee owed right now: only on an unpaid balance that is past due. */
export function lateFeeDue(
  row: Pick<PaymentCheckoutRow, "amount" | "paid_amount" | "status" | "due_date" | "late_fee">,
  now: Date = new Date(),
): number {
  const remaining = Math.max(0, Number(row.amount) - Number(row.paid_amount));
  if (remaining <= 0) return 0;
  // The due date decides. The "overdue" status only counts for a charge
  // with no due date, so a status set early can never add a fee early.
  const late = row.due_date ? isPastDue(row.due_date, now) : row.status === "overdue";
  return late ? Math.max(0, Number(row.late_fee ?? 0)) : 0;
}

/**
 * Money to send back after a Checkout payment lands: whatever takes the
 * charge past what was owed. `lateFeeCharged` is the late fee that was part
 * of this Checkout session (0 when none was), so a fee that was never
 * charged is not kept out of the refund.
 */
export function overpaymentExcess(input: {
  amountDue: number;
  priorPaid: number;
  sessionPaid: number;
  lateFeeCharged: number;
}): number {
  const lateFee = Math.max(0, Math.min(Number(input.lateFeeCharged) || 0, input.sessionPaid));
  const towardCharge = input.sessionPaid - lateFee;
  const excess = input.priorPaid + towardCharge - input.amountDue;
  return Math.max(0, Math.min(Math.round(excess * 100) / 100, input.sessionPaid));
}

/** The single source of truth for what a member is charged at checkout. */
export function computeCheckoutAmount(row: PaymentCheckoutRow, now: Date = new Date()): number {
  const remaining = Math.max(0, Number(row.amount) - Number(row.paid_amount));
  return Math.round((remaining + lateFeeDue(row, now)) * 100) / 100;
}

export async function loadPaymentForCheckout(
  supabase: SupabaseClient,
  paymentId: string,
  parentToken?: string,
) {
  let query = supabase
    .from("payments")
    .select("*, payment_items(title), member_profiles(full_name, email), organizations(name)")
    .eq("id", paymentId);

  if (parentToken) {
    query = query.eq("parent_pay_token", parentToken);
  }

  return query.single();
}
