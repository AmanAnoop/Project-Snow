import { describe, expect, it } from "vitest";
import { overpaymentExcess } from "@/lib/payment-checkout";

describe("overpayment refund", () => {
  it("refunds nothing for an exact payment", () => {
    expect(overpaymentExcess({ amountDue: 100, priorPaid: 0, sessionPaid: 100, lateFeeCharged: 0 })).toBe(0);
  });

  it("refunds a second full payment of the same charge", () => {
    expect(overpaymentExcess({ amountDue: 100, priorPaid: 100, sessionPaid: 100, lateFeeCharged: 0 })).toBe(100);
  });

  it("refunds the full excess when no late fee was charged, even if the charge has one configured", () => {
    // The old formula always subtracted the configured late fee and kept 25 it never charged.
    expect(overpaymentExcess({ amountDue: 100, priorPaid: 60, sessionPaid: 100, lateFeeCharged: 0 })).toBe(60);
  });

  it("keeps a late fee that this payment actually included", () => {
    expect(overpaymentExcess({ amountDue: 100, priorPaid: 0, sessionPaid: 125, lateFeeCharged: 25 })).toBe(0);
    expect(overpaymentExcess({ amountDue: 100, priorPaid: 100, sessionPaid: 125, lateFeeCharged: 25 })).toBe(100);
  });

  it("never refunds more than this payment", () => {
    expect(overpaymentExcess({ amountDue: 100, priorPaid: 500, sessionPaid: 40, lateFeeCharged: 0 })).toBe(40);
  });

  it("rounds to cents", () => {
    expect(overpaymentExcess({ amountDue: 33.33, priorPaid: 0, sessionPaid: 33.34, lateFeeCharged: 0 })).toBe(0.01);
  });
});
