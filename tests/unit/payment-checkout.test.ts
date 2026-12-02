import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeCheckoutAmount, type PaymentCheckoutRow } from "@/lib/payment-checkout";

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
    expect(computeCheckoutAmount(row({ due_date: "2026-11-01" }))).toBe(600);
  });

  it("charges only the remaining balance", () => {
    expect(computeCheckoutAmount(row({ paid_amount: 150, due_date: "2026-11-01" }))).toBe(450);
  });

  it("adds the late fee once the due date has passed", () => {
    expect(computeCheckoutAmount(row({ due_date: "2026-10-01" }))).toBe(625);
  });

  it("adds the late fee when the payment is marked overdue", () => {
    expect(computeCheckoutAmount(row({ status: "overdue" }))).toBe(625);
  });

  it("does not add a late fee before the due date", () => {
    expect(computeCheckoutAmount(row({ due_date: "2026-10-16" }))).toBe(600);
  });

  it("never returns a negative amount when a payment is overpaid", () => {
    expect(computeCheckoutAmount(row({ paid_amount: 700, due_date: "2026-11-01" }))).toBe(0);
  });

  it("rounds to cents", () => {
    expect(computeCheckoutAmount(row({ amount: 100.1, paid_amount: 33.33, due_date: "2026-11-01" }))).toBe(66.77);
  });

  it("treats numeric strings from the database as numbers", () => {
    const fromDb = row({ due_date: "2026-11-01" });
    (fromDb as unknown as Record<string, unknown>).amount = "600.00";
    (fromDb as unknown as Record<string, unknown>).paid_amount = "100.50";
    expect(computeCheckoutAmount(fromDb)).toBe(499.5);
  });

  // Known issues, tracked for the money-correctness PR (audit P1-25..31).
  it.todo("does not charge a late fee on a partial payment that is not yet due");
  it.todo("does not charge a late fee on a payment that is already fully paid");
});
