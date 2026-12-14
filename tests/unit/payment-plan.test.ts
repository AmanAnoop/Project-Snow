import { describe, expect, it } from "vitest";
import { addMonthsToKey, buildInstallmentSchedule, clampInstallments } from "@/lib/payment-plan";

describe("payment plan", () => {
  it("splits exactly, with the last installment taking the rounding", () => {
    const s = buildInstallmentSchedule(100, 3, "2026-01-15");
    expect(s.map((i) => i.amount)).toEqual([33.33, 33.33, 33.34]);
    expect(s.reduce((t, i) => t + i.amount * 100, 0)).toBe(10000);
    expect(s.map((i) => i.due_date)).toEqual(["2026-01-15", "2026-02-15", "2026-03-15"]);
  });
  it("clamps month ends and installment counts", () => {
    expect(addMonthsToKey("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsToKey("2026-11-30", 3)).toBe("2027-02-28");
    expect(clampInstallments(12)).toBe(6);
    expect(clampInstallments("x")).toBe(2);
  });
});
