import { describe, expect, it } from "vitest";
import { riskApprovalBlockers } from "@/lib/risk-config";

const base = {
  guest_ratio_checked: true,
  security_plan: true,
  emergency_plan: true,
  food_water_plan: true,
};

describe("riskApprovalBlockers", () => {
  it("allows a dry event with the core items done", () => {
    expect(riskApprovalBlockers(base, { alcohol: false })).toEqual([]);
  });

  it("blocks an alcohol event until policy, transport and a named sober monitor exist", () => {
    const blockers = riskApprovalBlockers(base, { alcohol: true });
    expect(blockers).toContain("Alcohol policy checklist completed");
    expect(blockers).toContain("Transportation plan in place");
    expect(blockers).toContain("At least one named sober monitor");
  });

  it("reads alcohol from the assessment when no event is linked", () => {
    const done = {
      ...base,
      alcohol_policy: true,
      transportation_plan: true,
      sober_monitors_assigned: true,
      metadata: { context: { alcohol: true }, monitorIds: ["m1"] },
    };
    expect(riskApprovalBlockers(done, null)).toEqual([]);
    expect(riskApprovalBlockers({ ...done, metadata: { context: { alcohol: true }, monitorIds: [] } }, null))
      .toEqual(["At least one named sober monitor"]);
  });

  it("lists missing core items", () => {
    expect(riskApprovalBlockers({}, null)).toHaveLength(4);
  });
});
