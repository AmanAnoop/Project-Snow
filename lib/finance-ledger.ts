/**
 * Dues ledger rules, in one place.
 *
 * The database computes the same thing in the `payment_balances` /
 * `member_balances` views and the `org_finance_summary` RPC (migration 074);
 * pages read those. This module is the reference implementation the views
 * mirror and the unit tests pin down, and it is used where charges are
 * already in memory (e.g. a member's own list).
 *
 * Rules
 * - Void charges (waived, refunded, cancelled) count for nothing. A "failed"
 * checkout leaves the charge owed.
 * - "Charged" is the charge amount. Late fees are added at checkout only when
 *   due (see `lateFeeDue`), so they are not part of the totals.
 * - Paying more than a charge leaves a credit. A member's total credit is
 *   applied to their own open charges, oldest due date first.
 * - Collected = charged − outstanding, so it can never exceed charged and the
 *   collection rate can never pass 100%. Credit nobody owes against yet is
 *   reported separately as `unappliedCredit`.
 * - A charge is overdue when something is still outstanding after credit and
 *   either its due date has fully passed in the chapter's time zone, or an
 *   officer marked it overdue. A charge paid off (or covered by credit) is
 *   never overdue, whatever its stored status says.
 */

import { DEFAULT_TIME_ZONE, isPastDateKey } from "@/lib/datetime";

export const VOID_PAYMENT_STATUSES = ["waived", "refunded", "cancelled"] as const;

export interface LedgerCharge {
  id: string;
  member_id: string | null;
  amount: number | string;
  paid_amount: number | string | null;
  status: string;
  due_date?: string | null;
  created_at?: string | null;
}

export interface LedgerChargeBalance {
  id: string;
  memberId: string | null;
  charged: number;
  paid: number;
  overpaid: number;
  creditApplied: number;
  outstanding: number;
  overdue: boolean;
  dueDate: string | null;
}

export interface LedgerMemberBalance {
  memberId: string;
  charged: number;
  paid: number;
  credit: number;
  creditApplied: number;
  creditAvailable: number;
  outstanding: number;
  overdueAmount: number;
  overdueCharges: number;
  nextDueDate: string | null;
}

export interface LedgerSummary {
  charged: number;
  collected: number;
  outstanding: number;
  overdueAmount: number;
  overdueCharges: number;
  membersOwing: number;
  membersOverdue: number;
  unappliedCredit: number;
  /** Whole percent, 0–100; null when nothing has been charged. */
  collectionRate: number | null;
}

const cents = (n: number) => Math.round(n * 100) / 100;
const num = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

function chargeOrder(a: LedgerCharge, b: LedgerCharge): number {
  const ad = a.due_date ?? null;
  const bd = b.due_date ?? null;
  if (ad !== bd) {
    if (ad === null) return 1;
    if (bd === null) return -1;
    return ad < bd ? -1 : 1;
  }
  const ac = a.created_at ?? "";
  const bc = b.created_at ?? "";
  if (ac !== bc) return ac < bc ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function computeLedger(
  charges: LedgerCharge[],
  opts: { timeZone?: string; now?: Date } = {},
): { charges: LedgerChargeBalance[]; members: LedgerMemberBalance[]; summary: LedgerSummary } {
  const timeZone = opts.timeZone ?? DEFAULT_TIME_ZONE;
  const now = opts.now ?? new Date();
  const live = charges
    .filter((c) => !(VOID_PAYMENT_STATUSES as readonly string[]).includes(c.status))
    .slice()
    .sort(chargeOrder);

  const creditByMember = new Map<string, number>();
  for (const c of live) {
    if (!c.member_id) continue;
    const over = Math.max(0, num(c.paid_amount) - num(c.amount));
    if (over > 0) creditByMember.set(c.member_id, (creditByMember.get(c.member_id) ?? 0) + over);
  }

  const remainingCredit = new Map(creditByMember);
  const balances: LedgerChargeBalance[] = live.map((c) => {
    const charged = num(c.amount);
    const paid = num(c.paid_amount);
    const rawOpen = Math.max(0, charged - paid);
    let creditApplied = 0;
    if (c.member_id && rawOpen > 0) {
      const left = remainingCredit.get(c.member_id) ?? 0;
      creditApplied = Math.min(rawOpen, left);
      remainingCredit.set(c.member_id, left - creditApplied);
    }
    const outstanding = cents(rawOpen - creditApplied);
    const dueDate = c.due_date ? String(c.due_date).slice(0, 10) : null;
    const overdue =
      outstanding > 0 && (c.status === "overdue" || (dueDate !== null && isPastDateKey(dueDate, timeZone, now)));
    return {
      id: c.id,
      memberId: c.member_id,
      charged: cents(charged),
      paid: cents(paid),
      overpaid: cents(Math.max(0, paid - charged)),
      creditApplied: cents(creditApplied),
      outstanding,
      overdue,
      dueDate,
    };
  });

  const byMember = new Map<string, LedgerMemberBalance>();
  for (const b of balances) {
    if (!b.memberId) continue;
    const row = byMember.get(b.memberId) ?? {
      memberId: b.memberId,
      charged: 0,
      paid: 0,
      credit: 0,
      creditApplied: 0,
      creditAvailable: 0,
      outstanding: 0,
      overdueAmount: 0,
      overdueCharges: 0,
      nextDueDate: null,
    };
    row.charged += b.charged;
    row.paid += b.paid;
    row.credit += b.overpaid;
    row.creditApplied += b.creditApplied;
    row.outstanding += b.outstanding;
    if (b.overdue) {
      row.overdueAmount += b.outstanding;
      row.overdueCharges += 1;
    }
    if (b.outstanding > 0 && b.dueDate && (!row.nextDueDate || b.dueDate < row.nextDueDate)) row.nextDueDate = b.dueDate;
    byMember.set(b.memberId, row);
  }
  const members = [...byMember.values()].map((m) => ({
    ...m,
    charged: cents(m.charged),
    paid: cents(m.paid),
    credit: cents(m.credit),
    creditApplied: cents(m.creditApplied),
    creditAvailable: cents(m.credit - m.creditApplied),
    outstanding: cents(m.outstanding),
    overdueAmount: cents(m.overdueAmount),
  }));

  const charged = cents(balances.reduce((s, b) => s + b.charged, 0));
  const outstanding = cents(balances.reduce((s, b) => s + b.outstanding, 0));
  const summary: LedgerSummary = {
    charged,
    collected: cents(charged - outstanding),
    outstanding,
    overdueAmount: cents(balances.filter((b) => b.overdue).reduce((s, b) => s + b.outstanding, 0)),
    overdueCharges: balances.filter((b) => b.overdue).length,
    membersOwing: members.filter((m) => m.outstanding > 0).length,
    membersOverdue: members.filter((m) => m.overdueAmount > 0).length,
    unappliedCredit: cents(members.reduce((s, m) => s + m.creditAvailable, 0)),
    collectionRate: charged > 0 ? Math.min(100, Math.round(((charged - outstanding) / charged) * 100)) : null,
  };

  return { charges: balances, members, summary };
}

/** Percent of `part` in `whole`, whole number, clamped to 0–100; null if whole is 0. */
export function percentOf(part: number, whole: number): number | null {
  if (!(whole > 0)) return null;
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}
