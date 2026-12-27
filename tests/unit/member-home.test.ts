import { describe, expect, it } from "vitest";
import { memberBalance } from "@/lib/member-home";

const now = new Date("2026-12-06T12:00:00Z");

describe("memberBalance", () => {
  it("adds up only this member's unpaid amounts", () => {
    const b = memberBalance(
      [
        { member_id: "me", amount: 600, paid_amount: 250, due_date: "2026-12-20" },
        { member_id: "me", amount: 50, paid_amount: 0, due_date: "2026-12-10" },
        { member_id: "other", amount: 600, paid_amount: 0 },
      ],
      "me",
      "America/Chicago",
      now,
    );
    expect(b.owed).toBe(400);
    expect(b.overdue).toBe(false);
    expect(b.nextDue).toBe("2026-12-10");
  });

  it("flags overdue from status or a past due date", () => {
    expect(memberBalance([{ member_id: "me", amount: 10, paid_amount: 0, status: "overdue" }], "me", "America/Chicago", now).overdue).toBe(true);
    expect(memberBalance([{ member_id: "me", amount: 10, paid_amount: 0, due_date: "2026-11-01" }], "me", "America/Chicago", now).overdue).toBe(true);
  });

  it("is zero when paid up, overpaid, or the member is unknown", () => {
    expect(memberBalance([{ member_id: "me", amount: 600, paid_amount: 650 }], "me", "America/Chicago", now)).toEqual({ owed: 0, overdue: false, nextDue: null });
    expect(memberBalance([{ member_id: "me", amount: 600, paid_amount: 0 }], null, "America/Chicago", now).owed).toBe(0);
  });

  it("does not call a fully paid overdue-dated charge overdue", () => {
    expect(memberBalance([{ member_id: "me", amount: 600, paid_amount: 600, due_date: "2026-11-01", status: "paid" }], "me", "America/Chicago", now).overdue).toBe(false);
  });
});
