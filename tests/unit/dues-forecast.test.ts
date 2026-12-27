import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeDuesForecast as forecastWith, type PaymentSummary } from "@/lib/dues-forecast";
import { computeLedger } from "@/lib/finance-ledger";

/** With the chapter's own totals for the same charges, as the pages pass them. */
const computeDuesForecast = (payments: PaymentSummary[]) => forecastWith(payments, computeLedger(payments.map((x) => ({ ...x }))).summary);

const p = (o: Partial<PaymentSummary>): PaymentSummary => ({
  id: Math.random().toString(36).slice(2),
  member_id: null,
  amount: 100,
  paid_amount: 0,
  status: "pending",
  due_date: null,
  category: "dues",
  ...o,
});

describe("computeDuesForecast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 15, 12));
  });
  afterEach(() => vi.useRealTimers());

  it("totals expected, collected and outstanding", () => {
    const f = computeDuesForecast([
      p({ amount: 600, paid_amount: 600, status: "paid" }),
      p({ amount: 600, paid_amount: 150, status: "partial" }),
      p({ amount: 600, paid_amount: 0, status: "overdue" }),
    ]);
    expect(f.totalExpected).toBe(1800);
    expect(f.totalCollected).toBe(750);
    expect(f.totalOutstanding).toBe(1050);
    expect(f.collectionRate).toBe(42);
    expect(f.overdueCount).toBe(1);
    expect(f.pendingCount).toBe(1);
  });

  it("counts every charge, as Dues does, and none that was waived, refunded or cancelled", () => {
    const f = computeDuesForecast([p({ amount: 600 }), p({ amount: 50, category: "merch" }), p({ category: null }), p({ status: "waived", amount: 999 }), p({ status: "refunded", amount: 999, paid_amount: 999 })]);
    expect(f.totalExpected).toBe(750);
    expect(f.months[0].expected).toBe(750);
    expect(f.pendingCount).toBe(3);
  });

  it("puts a due date on the first of a month in that month, whatever the time zone", () => {
    expect(computeDuesForecast([p({ amount: 70, due_date: "2026-11-01" })]).months.map((m) => m.expected)).toEqual([0, 70, 0, 0, 0, 0]);
  });

  it("returns a zero rate, not NaN, with no payments", () => {
    const f = computeDuesForecast([]);
    expect(f.collectionRate).toBe(0);
    expect(f.totalOutstanding).toBe(0);
    expect(f.months).toHaveLength(6);
  });

  it("never reports negative outstanding when overpaid", () => {
    expect(computeDuesForecast([p({ amount: 100, paid_amount: 120 })]).totalOutstanding).toBe(0);
  });

  it("buckets payments by due month, starting with the current month", () => {
    const f = computeDuesForecast([
      p({ amount: 100, due_date: "2026-10-20T12:00:00" }),
      p({ amount: 200, paid_amount: 50, due_date: "2026-11-05T12:00:00" }),
      p({ amount: 300, due_date: null }),
    ]);
    expect(f.months[0]).toMatchObject({ label: "Oct 2026", expected: 400 });
    expect(f.months[1]).toMatchObject({ label: "Nov 2026", expected: 200, collected: 50, outstanding: 150, collectionRate: 25 });
  });

  it("avoids floating point drift in totals", () => {
    const f = computeDuesForecast([p({ amount: 0.1 }), p({ amount: 0.2 })]);
    expect(f.totalExpected).toBe(0.3);
  });

  it("what someone paid too much covers their other charge, in the months and in what is pending", () => {
    const f = computeDuesForecast([p({ member_id: "m1", amount: 50, paid_amount: 100, status: "paid", due_date: "2026-10-20" }), p({ member_id: "m1", amount: 50, due_date: "2026-11-05" })]);
    expect([f.pendingCount, f.totalOutstanding]).toEqual([0, 0]);
    expect(f.months.slice(0, 2)).toMatchObject([{ expected: 50, collected: 50, outstanding: 0 }, { expected: 50, collected: 50, outstanding: 0, collectionRate: 100 }]);
  });

  it("nobody else's charge is covered by it, and the months add up to the totals", () => {
    const f = computeDuesForecast([p({ member_id: "m1", amount: 50, paid_amount: 80, status: "paid", due_date: "2026-10-20" }), p({ member_id: "m1", amount: 50, due_date: "2026-11-05" }), p({ member_id: "m2", amount: 50, due_date: "2026-11-05" })]);
    expect(f.pendingCount).toBe(2);
    expect(f.months[1]).toMatchObject({ expected: 100, collected: 30, outstanding: 70 });
    expect(f.months.reduce((s, m) => s + m.outstanding, 0)).toBe(f.totalOutstanding);
  });
});
