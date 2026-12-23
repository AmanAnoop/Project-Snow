import type { SupabaseClient } from "@supabase/supabase-js";
import { computeLedger, type LedgerCharge, type LedgerMemberBalance, type LedgerSummary } from "@/lib/finance-ledger";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { fetchAllRows } from "@/lib/supabase/paging";

/**
 * Dues numbers for a chapter. Every page that shows charged / collected /
 * outstanding / overdue reads this, so they cannot disagree.
 *
 * Reads the `org_finance_summary` RPC and `member_balances` view (migration
 * 074). If the database does not have them yet, falls back to the same rules
 * computed in TypeScript (lib/finance-ledger.ts) from the raw charges.
 *
 * Reads every row, past the 1,000 a single query returns. Throws when a read
 * fails: a total that is missing something must never look like a total.
 */
export interface FinanceSnapshot {
  summary: LedgerSummary;
  members: LedgerMemberBalance[];
}

type SummaryRow = {
  charged: number | string;
  collected: number | string;
  outstanding: number | string;
  overdue_amount: number | string;
  overdue_charges: number | string;
  members_owing: number | string;
  members_overdue: number | string;
  unapplied_credit: number | string;
  collection_rate: number | null;
};

type MemberRow = {
  member_id: string;
  charged: number | string;
  paid: number | string;
  credit: number | string;
  credit_applied: number | string;
  credit_available: number | string;
  outstanding: number | string;
  overdue_amount: number | string;
  overdue_charges: number | string;
  next_due_date: string | null;
};

const n = (v: unknown) => Number(v ?? 0) || 0;

export function summaryFromRow(row: SummaryRow): LedgerSummary {
  return {
    charged: n(row.charged),
    collected: n(row.collected),
    outstanding: n(row.outstanding),
    overdueAmount: n(row.overdue_amount),
    overdueCharges: n(row.overdue_charges),
    membersOwing: n(row.members_owing),
    membersOverdue: n(row.members_overdue),
    unappliedCredit: n(row.unapplied_credit),
    collectionRate: row.collection_rate == null ? null : n(row.collection_rate),
  };
}

export function memberFromRow(row: MemberRow): LedgerMemberBalance {
  return {
    memberId: String(row.member_id),
    charged: n(row.charged),
    paid: n(row.paid),
    credit: n(row.credit),
    creditApplied: n(row.credit_applied),
    creditAvailable: n(row.credit_available),
    outstanding: n(row.outstanding),
    overdueAmount: n(row.overdue_amount),
    overdueCharges: n(row.overdue_charges),
    nextDueDate: row.next_due_date,
  };
}

/** The database has no such function or view (as opposed to a read that failed). */
export function isMissingInDatabase(error: { code?: string } | null): boolean {
  return ["PGRST202", "PGRST205", "42883", "42P01"].includes(error?.code ?? "");
}

export async function loadFinanceSnapshot(supabase: SupabaseClient, orgId: string): Promise<FinanceSnapshot> {
  const [summaryRes, membersRes] = await Promise.all([
    supabase.rpc("org_finance_summary", { p_org_id: orgId }),
    fetchAllRows<MemberRow>(() => supabase.from("member_balances").select("*").eq("org_id", orgId), { key: "member_id" }),
  ]);
  const row = (Array.isArray(summaryRes.data) ? summaryRes.data[0] : summaryRes.data) as SummaryRow | null | undefined;
  if (!summaryRes.error && !membersRes.error && row) {
    return { summary: summaryFromRow(row), members: membersRes.data.map(memberFromRow) };
  }
  if (summaryRes.error && !isMissingInDatabase(summaryRes.error)) throw summaryRes.error;
  if (membersRes.error && !isMissingInDatabase(membersRes.error)) throw membersRes.error;

  // Database without migration 074: same rules, computed here.
  const [charges, timeZone] = await Promise.all([
    fetchAllRows<LedgerCharge>(() =>
      supabase.from("payments").select("id, member_id, amount, paid_amount, status, due_date, created_at").eq("org_id", orgId)),
    loadOrgTimeZone(supabase, orgId),
  ]);
  if (charges.error) throw charges.error;
  const ledger = computeLedger(charges.data, { timeZone });
  return { summary: ledger.summary, members: ledger.members };
}
