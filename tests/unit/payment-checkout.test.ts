import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeCheckoutAmount, isPastDue, lateFeeDue, type PaymentCheckoutRow } from "@/lib/payment-checkout";

const CENTRAL = "America/Chicago";
const PACIFIC = "America/Los_Angeles";

function row(overrides: Partial<PaymentCheckoutRow>): PaymentCheckoutRow {
  return {
    id: "p1",
    org_id: "o1",
    amount: 600,
    paid_amount: 0,
    status: "pending",
    due_date: null,
    late_fee: 25,
    ...overrides,
  };
}

describe("computeCheckoutAmount (what a member is charged at checkout)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-15T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("charges the full amount when nothing is paid and it is not late", () => {
    expect(computeCheckoutAmount(row({ due_date: "2026-11-01" }), CENTRAL)).toBe(600);
  });

  it("charges only the remaining balance", () => {
    expect(computeCheckoutAmount(row({ paid_amount: 150, due_date: "2026-11-01" }), CENTRAL)).toBe(450);
  });

  it("adds the late fee once the due date has passed", () => {
    expect(computeCheckoutAmount(row({ due_date: "2026-10-01" }), CENTRAL)).toBe(625);
  });

  it("adds the late fee when the payment is marked overdue", () => {
    expect(computeCheckoutAmount(row({ status: "overdue" }), CENTRAL)).toBe(625);
  });

  it("does not add a late fee before the due date", () => {
    expect(computeCheckoutAmount(row({ due_date: "2026-10-16" }), CENTRAL)).toBe(600);
  });

  it("never returns a negative amount when a payment is overpaid", () => {
    expect(computeCheckoutAmount(row({ paid_amount: 700, due_date: "2026-11-01" }), CENTRAL)).toBe(0);
  });

  it("rounds to cents", () => {
    expect(computeCheckoutAmount(row({ amount: 100.1, paid_amount: 33.33, due_date: "2026-11-01" }), CENTRAL)).toBe(66.77);
  });

  it("treats numeric strings from the database as numbers", () => {
    const fromDb = row({ due_date: "2026-11-01" });
    (fromDb as unknown as Record<string, unknown>).amount = "600.00";
    (fromDb as unknown as Record<string, unknown>).paid_amount = "100.50";
    expect(computeCheckoutAmount(fromDb, CENTRAL)).toBe(499.5);
  });

  it("does not charge a late fee on a partial payment that is not yet due", () => {
    expect(computeCheckoutAmount(row({ status: "partial", paid_amount: 100, due_date: "2026-11-01" }), CENTRAL)).toBe(500);
  });

  it("does not charge a late fee on a charge that is already fully paid", () => {
    expect(computeCheckoutAmount(row({ status: "paid", paid_amount: 600, due_date: "2026-10-01" }), CENTRAL)).toBe(0);
    expect(lateFeeDue(row({ status: "overdue", paid_amount: 600 }), CENTRAL)).toBe(0);
  });

  it("does not charge a late fee on the due date itself, however late it is", () => {
    // 11:30pm Pacific on the due date = 06:30 UTC the next day.
    const lateEvening = new Date("2026-10-16T06:30:00Z");
    expect(computeCheckoutAmount(row({ due_date: "2026-10-15" }), PACIFIC, lateEvening)).toBe(600);
  });

  it("does not charge a late fee the evening before the due date", () => {
    // 7pm Central on Oct 14 = 00:00 UTC Oct 15, which a UTC comparison would call late.
    expect(isPastDue("2026-10-15", CENTRAL, new Date("2026-10-15T00:00:00Z"))).toBe(false);
  });

  it("charges the late fee from the day after the due date", () => {
    expect(isPastDue("2026-10-15", CENTRAL, new Date("2026-10-16T12:00:00Z"))).toBe(true);
  });

  it("treats a missing or malformed due date as not late", () => {
    expect(isPastDue(null, CENTRAL)).toBe(false);
    expect(isPastDue("soon", CENTRAL)).toBe(false);
  });
});
