import { describe, expect, it } from "vitest";
import { splitReimbursementsForBudget, type ReimbursementRow } from "@/lib/budget-sync";

const r = (id: string, amount: number, status: string, extra: Partial<ReimbursementRow> = {}): ReimbursementRow => ({
  id, amount, status, category: "food", ...extra,
});

describe("splitReimbursementsForBudget", () => {
  const rows = [
    r("a", 100, "paid", { event_id: "e1", budget_line_id: "L1" }),
    r("b", 40, "paid", { event_id: "e1", budget_line_id: "L1" }),
    r("c", 25, "approved", { event_id: "e1", budget_line_id: "L1" }),
    r("d", 60, "paid", { event_id: "e1" }),
    r("e", 80, "paid", { event_id: "e2" }),
    r("f", 10, "paid", { budget_line_id: "OTHER" }),
  ];

  it("counts paid reimbursements on the line they were filed against, once", () => {
    const { unlinked, paidByLine } = splitReimbursementsForBudget(rows, { eventId: "e1", lineIds: new Set(["L1"]) });
    expect(paidByLine.get("L1")).toBe(140);
    expect(unlinked.map((x) => x.id)).toEqual(["d"]); // only this event, not linked here
  });

  it("a chapter budget sees every reimbursement; links to other budgets' lines fall back to the shared line", () => {
    const { unlinked, paidByLine } = splitReimbursementsForBudget(rows, { eventId: null, lineIds: new Set() });
    expect(paidByLine.size).toBe(0);
    expect(unlinked).toHaveLength(6);
  });
});
