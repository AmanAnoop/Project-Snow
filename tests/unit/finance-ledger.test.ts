import { describe, expect, it } from "vitest";
import { computeLedger, percentOf, type LedgerCharge } from "@/lib/finance-ledger";

const NOW = new Date("2026-12-08T01:00:00Z"); // Dec 7, 7pm in Chicago

function charge(p: Partial<LedgerCharge> & { id: string }): LedgerCharge {
  return { member_id: "m1", amount: 100, paid_amount: 0, status: "pending", due_date: null, created_at: "2026-01-01", ...p };
}

describe("dues ledger", () => {
  it("credits an overpayment to the member's oldest open charge", () => {
    // The audit case: paid far more on one charge, still "overdue" on others.
    const { charges, members, summary } = computeLedger(
      [
        charge({ id: "a", amount: 650, paid_amount: 10000, status: "paid", due_date: "2026-10-15" }),
        charge({ id: "b", amount: 150, status: "overdue", due_date: "2026-10-26" }),
        charge({ id: "c", amount: 650, status: "pending", due_date: null }),
      ],
      { now: NOW },
    );
    expect(charges.find((c) => c.id === "b")).toMatchObject({ creditApplied: 150, outstanding: 0, overdue: false });
    expect(charges.find((c) => c.id === "c")).toMatchObject({ creditApplied: 650, outstanding: 0 });
    expect(members[0]).toMatchObject({ outstanding: 0, overdueAmount: 0, credit: 9350, creditAvailable: 8550 });
    expect(summary).toMatchObject({ charged: 1450, collected: 1450, outstanding: 0, membersOverdue: 0, unappliedCredit: 8550, collectionRate: 100 });
  });

  it("never reports more than 100% collected", () => {
    const { summary } = computeLedger([charge({ id: "a", amount: 100, paid_amount: 228, status: "paid" })], { now: NOW });
    expect(summary.collectionRate).toBe(100);
    expect(summary.collected).toBe(100);
  });

  it("applies credit oldest due date first, undated last", () => {
    const { charges } = computeLedger(
      [
        charge({ id: "undated", amount: 50 }),
        charge({ id: "late", amount: 50, due_date: "2026-11-01" }),
        charge({ id: "early", amount: 50, due_date: "2026-09-01" }),
        charge({ id: "over", amount: 10, paid_amount: 80, status: "paid", due_date: "2026-12-01" }),
      ],
      { now: NOW },
    );
    const by = Object.fromEntries(charges.map((c) => [c.id, c.outstanding]));
    expect(by).toMatchObject({ early: 0, late: 30, undated: 50 });
  });

  it("does not move credit between members", () => {
    const { members } = computeLedger(
      [
        charge({ id: "a", member_id: "m1", amount: 10, paid_amount: 100, status: "paid" }),
        charge({ id: "b", member_id: "m2", amount: 50 }),
      ],
      { now: NOW },
    );
    expect(members.find((m) => m.memberId === "m2")?.outstanding).toBe(50);
  });

  it("ignores waived and refunded charges but keeps failed ones owed", () => {
    const { summary } = computeLedger(
      [
        charge({ id: "w", amount: 500, status: "waived" }),
        charge({ id: "r", amount: 500, paid_amount: 500, status: "refunded" }),
        charge({ id: "f", amount: 40, status: "failed" }),
      ],
      { now: NOW },
    );
    expect(summary).toMatchObject({ charged: 40, outstanding: 40 });
  });

  it("counts a charge overdue only after its due date has ended in the chapter's zone", () => {
    const due = charge({ id: "a", due_date: "2026-12-07" });
    // 7pm Dec 7 in Chicago: still the due date.
    expect(computeLedger([due], { now: NOW, timeZone: "America/Chicago" }).summary.overdueCharges).toBe(0);
    // Same instant is already Dec 8 in UTC — but the chapter is in Chicago.
    expect(computeLedger([due], { now: NOW, timeZone: "UTC" }).summary.overdueCharges).toBe(1);
  });

  it("counts members overdue and charges overdue separately", () => {
    const { summary } = computeLedger(
      [
        charge({ id: "a", member_id: "m1", due_date: "2026-10-01" }),
        charge({ id: "b", member_id: "m1", due_date: "2026-10-02" }),
        charge({ id: "c", member_id: "m2", due_date: "2026-10-03" }),
        charge({ id: "d", member_id: "m3", due_date: "2026-12-31" }),
      ],
      { now: NOW },
    );
    expect(summary).toMatchObject({ overdueCharges: 3, membersOverdue: 2, membersOwing: 3 });
  });

  it("respects an officer marking a charge overdue before its due date", () => {
    const { summary } = computeLedger([charge({ id: "a", status: "overdue", due_date: "2026-12-31" })], { now: NOW });
    expect(summary).toMatchObject({ overdueCharges: 1, membersOverdue: 1 });
  });

  it("treats an undated charge as overdue only when marked so", () => {
    const { summary } = computeLedger([charge({ id: "a", status: "overdue" }), charge({ id: "b", member_id: "m2" })], { now: NOW });
    expect(summary.overdueCharges).toBe(1);
  });

  it("returns a null rate when nothing is charged", () => {
    expect(computeLedger([], { now: NOW }).summary.collectionRate).toBeNull();
  });
});

describe("percentOf", () => {
  it("rounds and clamps", () => {
    expect(percentOf(2, 6)).toBe(33);
    expect(percentOf(228, 100)).toBe(100);
    expect(percentOf(1, 0)).toBeNull();
  });
});
