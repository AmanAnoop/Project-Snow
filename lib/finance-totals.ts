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
 * | Received, reimbursed, donated       | loadMoneyLedger  |
 * | Spent from the bank account         | loadBankSpending |
 * | All chapters together               | loadPlatformMoney |
 *
 * "Collected" and "received" differ by the credit nobody owes against yet:
 * received = collected + unappliedCredit. A payment plan changes when a charge
 * is paid, never how much, so plans are in none of these.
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

/**
 * Money in and out as the budget shows it: payments received by category,
 * donations, and reimbursements that are paid or approved and waiting.
 */
export async function loadMoneyLedger(supabase: SupabaseClient, orgId: string): Promise<FinanceLedger> {
  return (await loadFinanceLedger(supabase, orgId)).ledger;
}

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
  /** Everything paid on charges, part payments included, refunds taken off. */
  paymentsReceived: number;
  donationsReceived: number;
}

/** Every chapter together (`platform_money_totals`, migration 320). Needs the server's client. */
export async function loadPlatformMoney(service: SupabaseClient): Promise<PlatformMoney> {
  const { data, error } = await service.rpc("platform_money_totals").single();
  if (error) throw error;
  const row = data as { payments_received: number | string; donations_received: number | string };
  return { paymentsReceived: Number(row.payments_received), donationsReceived: Number(row.donations_received) };
}
