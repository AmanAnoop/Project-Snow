import { describe, expect, it } from "vitest";
import { membersOwing } from "@/lib/dues-owing";

const now = new Date("2026-12-03T12:00:00Z");

describe("who still owes", () => {
  it("adds up each member's unpaid charges and skips paid ones", () => {
    const rows = membersOwing(
      [
        { member_id: "a", amount: 600, paid_amount: 250, status: "pending", due_date: "2026-12-10" },
        { member_id: "a", amount: 50, paid_amount: 0, status: "pending", due_date: "2026-12-05" },
        { member_id: "b", amount: 600, paid_amount: 600, status: "paid" },
      ],
      "America/Chicago",
      now,
    );
    expect(rows).toEqual([{ memberId: "a", owed: 400, overdue: false, dueDate: "2026-12-05" }]);
  });

  it("puts overdue members first, then the largest balance", () => {
    const rows = membersOwing(
      [
        { member_id: "big", amount: 900, paid_amount: 0, status: "pending", due_date: "2026-12-20" },
        { member_id: "late", amount: 100, paid_amount: 0, status: "overdue", due_date: "2026-11-01" },
        { member_id: "pastdue", amount: 200, paid_amount: 0, status: "pending", due_date: "2026-12-01" },
      ],
      "America/Chicago",
      now,
    );
    expect(rows.map((r) => r.memberId)).toEqual(["pastdue", "late", "big"]);
    expect(rows[0].overdue).toBe(true);
  });

  it("ignores waived, cancelled and unassigned charges, and overpayments", () => {
    expect(
      membersOwing(
        [
          { member_id: "a", amount: 600, paid_amount: 0, status: "waived" },
          { member_id: "b", amount: 600, paid_amount: 0, status: "cancelled" },
          { member_id: null, amount: 600, paid_amount: 0, status: "pending" },
          { member_id: "c", amount: 100, paid_amount: 150, status: "paid" },
        ],
        "America/Chicago",
        now,
      ),
    ).toEqual([]);
  });
});
