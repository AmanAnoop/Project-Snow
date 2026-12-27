import type { LedgerMemberBalance } from "@/lib/finance-ledger";
import type { MemberProfile } from "@/types";

export interface MemberCostRow {
  memberId: string;
  fullName: string;
  membershipStatus: string;
  duesPaid: number;
  duesOwed: number;
  reimbSubmitted: number;
  estimatedChapterCost: number;
}

export interface ReimbForCost {
  submitted_by: string | null;
  amount: number;
  status: string;
}

export function computePerMemberCost(
  members: MemberProfile[],
  /** Each member's dues as Dues shows them (loadMemberDues). */
  balances: Array<Pick<LedgerMemberBalance, "memberId" | "paid" | "outstanding">>,
  reimbursements: ReimbForCost[],
  totalChapterSpend: number,
): MemberCostRow[] {
  const active = members.filter((m) =>
    ["active", "new_member"].includes(m.membership_status),
  );
  const activeCount = Math.max(active.length, 1);

  const spendPerMember = totalChapterSpend / activeCount;

  return active.map((m) => {
    const mine = balances.find((b) => b.memberId === m.id);

    const reimbSubmitted = reimbursements
      .filter((r) => r.submitted_by === m.user_id && r.status !== "denied")
      .reduce((s, r) => s + Number(r.amount), 0);

    return {
      memberId: m.id,
      fullName: m.full_name,
      membershipStatus: m.membership_status,
      duesPaid: mine?.paid ?? 0,
      duesOwed: mine?.outstanding ?? 0,
      reimbSubmitted,
      estimatedChapterCost: Math.round(spendPerMember * 100) / 100,
    };
  }).sort((a, b) => b.duesOwed - a.duesOwed);
}
