import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFinanceLedger, type FinanceLedger } from "@/lib/budget-sync";
import type { LedgerMemberBalance, LedgerSummary } from "@/lib/finance-ledger";
import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { fetchAllRows } from "@/lib/supabase/paging";

/**
 * One source for each money total. A page or route that shows one of these
 * numbers calls the function here and adds nothing up itself. Every function
 * reads all rows and throws when a read fails, so a total is never short.
 *
 * | Number                              | Function         |
 * | ----------------------------------- | ---------------- |
 * | Charged, collected, owed, overdue   | loadDuesTotals   |
 * | The same for each member            | loadMemberDues   |
 * | The same, or null without access    | loadDuesTotalsIfAllowed |
 * | Received, reimbursed                | loadMoneyLedger  |
 * | Donated                             | loadCampaignGiving |
 * | Spent from the bank account         | loadBankSpending |
 * | All chapters together               | loadPlatformMoney |
 *
 * "Collected" is how much of what was charged is covered. "Received" is how
 * much money came in. A late fee is not part of the charge, so:
 *
 *   applied to charges = collected + unappliedCredit
 *   received           = applied to charges + late fees - late fees refunded
 *
 * A payment plan changes when a charge is paid, never how much, so plans are
 * in none of these.
 */

/**
 * The chapter's dues. Waived, refunded and cancelled charges count for nothing,
 * and paying too much on one charge covers the member's next one.
 */
export async function loadDuesTotals(supabase: SupabaseClient, orgId: string): Promise<LedgerSummary> {
  return (await loadFinanceSnapshot(supabase, orgId)).summary;
}

/** The same rules for each member who has a charge. */
export async function loadMemberDues(supabase: SupabaseClient, orgId: string): Promise<LedgerMemberBalance[]> {
  return (await loadFinanceSnapshot(supabase, orgId)).members;
}

/** The same rules for one member. Null when they were never charged. */
export async function loadOneMemberDues(supabase: SupabaseClient, orgId: string, memberId: string): Promise<LedgerMemberBalance | null> {
  return (await loadMemberDues(supabase, orgId)).find((m) => m.memberId === memberId) ?? null;
}

export type VisibleMemberDues = { state: "shown"; dues: LedgerMemberBalance | null } | { state: "hidden" } | { state: "failed" };

/**
 * One member's dues, for their page. The database leaves out charges a person
 * may not see, so an empty answer proves nothing: whether they may see them is
 * asked first. "shown" with no dues means the member was really never charged.
 */
export async function loadVisibleMemberDues(supabase: SupabaseClient, orgId: string, memberId: string, isSelf: boolean): Promise<VisibleMemberDues> {
  try {
    if (!isSelf) {
      const access = await supabase.rpc("can_view_org_payments", { p_org_id: orgId });
      if (access.error) throw access.error;
      if (access.data !== true) return { state: "hidden" };
    }
    return { state: "shown", dues: await loadOneMemberDues(supabase, orgId, memberId) };
  } catch (err) {
    console.error("[finance] a member's dues", (err as { code?: string })?.code ?? "failed");
    return { state: "failed" };
  }
}

/**
 * The chapter's dues for a page that everyone may open. Someone who may only
 * see their own charges gets null, and so does a read that failed: part of a
 * total is never shown as the total.
 */
export async function loadDuesTotalsIfAllowed(supabase: SupabaseClient, orgId: string): Promise<LedgerSummary | null> {
  const access = await supabase.rpc("can_view_org_payments", { p_org_id: orgId });
  if (access.error || access.data !== true) return null;
  try {
    return await loadDuesTotals(supabase, orgId);
  } catch (err) {
    console.error("[finance] dues totals", (err as { code?: string })?.code ?? "failed");
    return null;
  }
}

/**
 * Money in and out as the budget shows it: payments by category, late fees,
 * donations, and reimbursements that are paid or approved and waiting.
 * `totalCollected` is everything received.
 */
export async function loadMoneyLedger(supabase: SupabaseClient, orgId: string): Promise<FinanceLedger> {
  return (await loadFinanceLedger(supabase, orgId)).ledger;
}

export { loadCampaignGiving } from "@/lib/finance-campaigns";

export interface BankSpending {
  total: number;
  byCategory: Record<string, number>;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** Money that left the connected bank account since a moment. */
export async function loadBankSpending(supabase: SupabaseClient, orgId: string, since: Date): Promise<BankSpending> {
  const { data, error } = await fetchAllRows<{ id: string; amount: number | string; category_key: string | null }>(() =>
    supabase.from("finance_transactions").select("id, amount, category_key")
      .eq("org_id", orgId).eq("source", "plaid").lt("amount", 0).gte("occurred_at", since.toISOString()));
  if (error) throw error;
  let total = 0;
  const byCategory: Record<string, number> = {};
  for (const t of data) {
    const key = t.category_key ?? "misc";
    total = cents(total - Number(t.amount));
    byCategory[key] = cents((byCategory[key] ?? 0) - Number(t.amount));
  }
  return { total, byCategory };
}

export interface PlatformMoney {
  /** Paid on charges, part payments included, refunds taken off. */
  appliedToCharges: number;
  /** Late fees paid, less any refunded. */
  lateFees: number;
  /** Both together: the money that came in from payments. */
  paymentsReceived: number;
  donationsReceived: number;
}

/** Every chapter together (`platform_money_totals`, migration 320). Needs the server's client. */
export async function loadPlatformMoney(service: SupabaseClient): Promise<PlatformMoney> {
  const { data, error } = await service.rpc("platform_money_totals").single();
  if (error) throw error;
  const row = data as Record<"applied_to_charges" | "late_fees_received" | "donations_received", number | string>;
  const [appliedToCharges, lateFees] = [Number(row.applied_to_charges), Number(row.late_fees_received)];
  return { appliedToCharges, lateFees, paymentsReceived: cents(appliedToCharges + lateFees), donationsReceived: Number(row.donations_received) };
}
