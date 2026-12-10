import { describe, expect, it } from "vitest";
import { computeHealthScore, metricsNeedingWork } from "@/lib/health-score";

const base = {
  members: [{ membership_status: "active", payment_status: "current", attendance_rate: 100, forms_completed: 0, forms_required: 0 }],
  payments: [{ amount: 100, paid_amount: 228, status: "paid" }],
  pnmLeads: [{ status: "lead" }, { status: "lead" }],
  events: [],
  rsvps: [],
  tasks: [{ status: "todo" }],
  reimbursements: [],
  budgets: [],
  orgType: "fraternity",
};

describe("health score", () => {
  it("never scores dues above what was charged", () => {
    const r = computeHealthScore(base);
    expect(r.breakdown.duesCollection).toBe(100);
  });

  it("uses the shared finance summary when given", () => {
    const r = computeHealthScore({ ...base, finance: { charged: 4950, collected: 2750 } });
    expect(r.breakdown.duesCollection).toBe(56);
  });

  it("counts every scored metric under 60 as needing work, including zeros", () => {
    const r = computeHealthScore(base);
    // recruitment 0/2 and tasks 0/1 are both 0/100.
    const needs = metricsNeedingWork(r.meta);
    expect(needs).toEqual(expect.arrayContaining(["recruitmentConversion", "officerTaskCompletion"]));
    expect(needs).not.toContain("duesCollection");
  });
});
