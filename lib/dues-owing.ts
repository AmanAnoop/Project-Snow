/** Who still owes money, worked out from charges. Pure, so it can be tested. */

import { isPastDateKey } from "@/lib/datetime";

export interface OwingCharge {
  member_id: string | null;
  amount: number | string;
  paid_amount: number | string;
  status: string;
  due_date?: string | null;
}

export interface OwingMember {
  memberId: string;
  owed: number;
  overdue: boolean;
  /** Earliest due date among the unpaid charges, if any. */
  dueDate: string | null;
}

/** One row per member with a balance: overdue first, then largest balance. */
export function membersOwing(charges: OwingCharge[], timeZone: string, now: Date = new Date()): OwingMember[] {
  const byMember = new Map<string, OwingMember>();
  for (const c of charges) {
    if (!c.member_id || c.status === "waived" || c.status === "cancelled" || c.status === "refunded") continue;
    const owed = Math.max(0, Number(c.amount) - Number(c.paid_amount));
    if (!(owed > 0)) continue;
    const late = c.status === "overdue" || isPastDateKey(c.due_date, timeZone, now);
    const row = byMember.get(c.member_id) ?? { memberId: c.member_id, owed: 0, overdue: false, dueDate: null };
    row.owed += owed;
    row.overdue = row.overdue || late;
    if (c.due_date && (!row.dueDate || c.due_date < row.dueDate)) row.dueDate = c.due_date;
    byMember.set(c.member_id, row);
  }
  return [...byMember.values()].sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.owed - a.owed);
}
