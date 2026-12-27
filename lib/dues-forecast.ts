import { VOID_PAYMENT_STATUSES, type LedgerSummary } from "@/lib/finance-ledger";

export interface PaymentSummary {
  id: string;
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
 * disagree. Only the months are worked out here, from the same charges: one
 * that was waived, refunded or cancelled counts for nothing.
 */
export function computeDuesForecast(payments: PaymentSummary[], totals: LedgerSummary): DuesForecast {
  const duesPayments = payments.filter((p) => !(VOID_PAYMENT_STATUSES as readonly string[]).includes(p.status));
  const pendingCount = Math.max(0, duesPayments.filter((p) => Number(p.paid_amount) < Number(p.amount)).length - totals.overdueCharges);

  const now = new Date();
  const months: DuesForecastMonth[] = [];

  for (let i = 0; i < 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const label = `${MONTH_LABELS[d.getMonth()]} ${d.getFullYear()}`;
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

    const inMonth = duesPayments.filter((p) => {
      if (!p.due_date) return i === 0;
      // A due date is a day, not a moment, so it is compared as written.
      return p.due_date.slice(0, 7) === month;
    });

    const expected = inMonth.reduce((s, p) => s + Number(p.amount), 0);
    const collected = inMonth.reduce((s, p) => s + Math.min(Number(p.paid_amount), Number(p.amount)), 0);
    const outstanding = Math.max(0, expected - collected);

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
