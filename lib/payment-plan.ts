/**
 * Installment schedule for a payment plan. Amounts are in cents-safe dollars
 * and always add up to exactly `remaining`; the last installment absorbs the
 * rounding. Dates are calendar days (YYYY-MM-DD), one month apart, clamped to
 * the end of shorter months (Jan 31 → Feb 28).
 */

export interface Installment {
  installment: number;
  due_date: string;
  amount: number;
  status: "pending";
}

export const MIN_INSTALLMENTS = 2;
export const MAX_INSTALLMENTS = 6;

export function clampInstallments(n: unknown): number {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return MIN_INSTALLMENTS;
  return Math.min(MAX_INSTALLMENTS, Math.max(MIN_INSTALLMENTS, v));
}

export function addMonthsToKey(key: string, months: number): string {
  const [y, m, d] = key.slice(0, 10).split("-").map(Number);
  const idx = y * 12 + (m - 1) + months;
  const ny = Math.floor(idx / 12);
  const nm = idx % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function buildInstallmentSchedule(remaining: number, installments: number, firstDueKey: string): Installment[] {
  const count = clampInstallments(installments);
  const totalCents = Math.max(0, Math.round(remaining * 100));
  const each = Math.floor(totalCents / count);
  return Array.from({ length: count }, (_, i) => ({
    installment: i + 1,
    due_date: addMonthsToKey(firstDueKey, i),
    amount: (i === count - 1 ? totalCents - each * (count - 1) : each) / 100,
    status: "pending" as const,
  }));
}
