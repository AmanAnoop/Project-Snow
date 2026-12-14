import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeDuesForecast, computeDuesSyncActual, type PaymentSummary } from "@/lib/dues-forecast";

const p = (o: Partial<PaymentSummary>): PaymentSummary => ({
  id: Math.random().toString(36).slice(2),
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

  it("ignores non-dues categories", () => {
    const f = computeDuesForecast([p({ amount: 600 }), p({ amount: 50, category: "merch" })]);
    expect(f.totalExpected).toBe(600);
  });

  it("counts uncategorised and fee payments as dues", () => {
    const f = computeDuesForecast([p({ category: null }), p({ category: "fees" })]);
    expect(f.totalExpected).toBe(200);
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
});

describe("computeDuesSyncActual (dues income written to the budget)", () => {
  it("sums collected dues and fees only", () => {
    expect(
      computeDuesSyncActual([
        p({ paid_amount: 600 }),
        p({ paid_amount: 25, category: "fees" }),
        p({ paid_amount: 40, category: "merch" }),
        p({ paid_amount: 10, category: null }),
      ]),
    ).toBe(635);
  });
});
