import { computeLedger, type LedgerSummary } from "@/lib/finance-ledger";

export interface PaymentSummary {
  id: string;
  /** Whose charge it is. Paying too much on one covers their others. */
  member_id: string | null;
  created_at?: string | null;
  amount: number;
  paid_amount: number;
  status: string;
  due_date: string | null;
  category: string | null;
}

export interface DuesForecastMonth {
  label: string;
  expected: number;
  collected: number;
  outstanding: number;
  collectionRate: number;
}

export interface DuesForecast {
  totalExpected: number;
  totalCollected: number;
  totalOutstanding: number;
  collectionRate: number;
  overdueCount: number;
  pendingCount: number;
  months: DuesForecastMonth[];
}

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The totals are the chapter's own (loadDuesTotals), so this page and Dues can't
 * disagree. Only the months are worked out here, by the same ledger rules: one
 * that was waived, refunded or cancelled counts for nothing, and what someone
 * paid too much covers their next charge.
 */
export function computeDuesForecast(payments: PaymentSummary[], totals: LedgerSummary): DuesForecast {
  const charges = computeLedger(payments).charges;
  const pendingCount = Math.max(0, charges.filter((c) => c.outstanding > 0).length - totals.overdueCharges);

  const now = new Date();
  const months: DuesForecastMonth[] = [];

  for (let i = 0; i < 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const label = `${MONTH_LABELS[d.getMonth()]} ${d.getFullYear()}`;
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

    // A due date is a day, not a moment, so it is compared as written.
    const inMonth = charges.filter((c) => (c.dueDate ? c.dueDate.slice(0, 7) === month : i === 0));

    const expected = inMonth.reduce((s, c) => s + c.charged, 0);
    const outstanding = inMonth.reduce((s, c) => s + c.outstanding, 0);
    const collected = expected - outstanding;

    months.push({
      label,
      expected: Math.round(expected * 100) / 100,
      collected: Math.round(collected * 100) / 100,
      outstanding: Math.round(outstanding * 100) / 100,
      collectionRate: expected > 0 ? Math.round((collected / expected) * 100) : 0,
    });
  }

  return {
    totalExpected: totals.charged,
    totalCollected: totals.collected,
    totalOutstanding: totals.outstanding,
    collectionRate: totals.collectionRate ?? 0,
    overdueCount: totals.overdueCharges,
    pendingCount,
    months,
  };
}
