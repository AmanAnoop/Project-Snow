import { describe, expect, it } from "vitest";
import {
  approvalState,
  approve,
  budgetLineAllowed,
  markPaid,
  nextStepLabel,
  requiredApprovals,
  sendBack,
  stepsAvailableTo,
  thresholdFromSettings,
  type RoutableReimbursement,
} from "@/lib/reimbursement-routing";

const NOW = "2026-12-10T15:00:00.000Z";
const base = (extra: Partial<RoutableReimbursement> = {}): RoutableReimbursement => ({
  amount: 100,
  status: "submitted",
  submitted_by: "member",
  receipt_url: "https://x/receipt.pdf",
  approval_threshold: 250,
  ...extra,
});
const treasurer = { userId: "t1", role: "treasurer" };
const president = { userId: "p1", role: "president" };

function apply(r: RoutableReimbursement, updates: Record<string, unknown>): RoutableReimbursement {
  return { ...r, ...updates } as RoutableReimbursement;
}

describe("thresholds", () => {
  it("reads the chapter setting with a default of 250", () => {
    expect(thresholdFromSettings({})).toBe(250);
    expect(thresholdFromSettings(null)).toBe(250);
    expect(thresholdFromSettings({ reimbursement_exec_threshold: 500 })).toBe(500);
    expect(thresholdFromSettings({ reimbursement_exec_threshold: "75" })).toBe(75);
    expect(thresholdFromSettings({ reimbursement_exec_threshold: -1 })).toBe(250);
    expect(thresholdFromSettings({ reimbursement_exec_threshold: "abc" })).toBe(250);
  });

  it("at or below the threshold needs the treasurer only; above needs both", () => {
    expect(requiredApprovals(base({ amount: 250 }))).toEqual(["treasurer"]);
    expect(requiredApprovals(base({ amount: 250.01 }))).toEqual(["treasurer", "president"]);
    expect(requiredApprovals(base({ amount: 300, approval_threshold: null }))).toEqual(["treasurer", "president"]);
  });
});

describe("approve", () => {
  it("treasurer approval alone approves a small request", () => {
    const r = approve(base(), "treasurer", treasurer, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.updates).toMatchObject({ status: "approved", treasurer_approved_by: "t1", reviewed_by: "t1" });
  });

  it("a large request stays submitted until the president also approves", () => {
    const big = base({ amount: 600 });
    const first = approve(big, "treasurer", treasurer, NOW);
    expect(first.ok && first.updates.status).toBeUndefined();
    expect(first.ok && first.message).toMatch(/still needs president/);
    const after = apply(big, first.ok ? first.updates : {});
    expect(approvalState(after).missing).toEqual(["president"]);
    const second = approve(after, "president", president, NOW);
    expect(second.ok && second.updates.status).toBe("approved");
  });

  it("the president can go first", () => {
    const big = base({ amount: 600 });
    const first = approve(big, "president", president, NOW);
    expect(first.ok).toBe(true);
    const second = approve(apply(big, first.ok ? first.updates : {}), "treasurer", treasurer, NOW);
    expect(second.ok && second.updates.status).toBe("approved");
  });

  it("refuses without a receipt", () => {
    const r = approve(base({ receipt_url: " " }), "treasurer", treasurer, NOW);
    expect(r).toMatchObject({ ok: false, status: 400 });
    expect(!r.ok && r.error).toMatch(/receipt/i);
  });

  it("refuses the requester approving their own", () => {
    const r = approve(base({ submitted_by: "t1" }), "treasurer", treasurer, NOW);
    expect(r).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses the same person giving both approvals", () => {
    const owner = { userId: "o1", role: "owner" };
    const big = base({ amount: 600 });
    const first = approve(big, "treasurer", owner, NOW);
    const second = approve(apply(big, first.ok ? first.updates : {}), "president", owner, NOW);
    expect(second).toMatchObject({ ok: false, status: 403 });
  });

  it("checks roles per step", () => {
    expect(approve(base({ amount: 600 }), "president", { userId: "v", role: "vice_president" }, NOW).ok).toBe(false);
    expect(approve(base(), "treasurer", { userId: "s", role: "social_chair" }, NOW).ok).toBe(false);
    expect(approve(base({ amount: 600 }), "president", { userId: "o", role: "owner" }, NOW).ok).toBe(true);
  });

  it("refuses an unneeded president step and repeated steps", () => {
    expect(approve(base(), "president", president, NOW)).toMatchObject({ ok: false, status: 400 });
    const r = base({ amount: 600, treasurer_approved_at: NOW, treasurer_approved_by: "t1" });
    expect(approve(r, "treasurer", { userId: "t2", role: "treasurer" }, NOW)).toMatchObject({ ok: false, status: 409 });
  });

  it("only approves submitted requests", () => {
    expect(approve(base({ status: "needs_info" }), "treasurer", treasurer, NOW).ok).toBe(false);
    expect(approve(base({ status: "approved" }), "treasurer", treasurer, NOW).ok).toBe(false);
  });

  it("lists the steps a person could give", () => {
    expect(stepsAvailableTo(base({ amount: 600 }), president)).toEqual(["treasurer", "president"]);
    expect(stepsAvailableTo(base({ amount: 600 }), treasurer)).toEqual(["treasurer"]);
    expect(stepsAvailableTo(base({ submitted_by: "p1" }), president)).toEqual([]);
  });
});

describe("markPaid", () => {
  it("pays approved requests with complete approvals", () => {
    const r = base({ status: "approved", treasurer_approved_at: NOW, treasurer_approved_by: "t1" });
    expect(markPaid(r, treasurer, NOW)).toMatchObject({ ok: true, updates: { status: "paid", paid_at: NOW } });
  });

  it("refuses anything not approved", () => {
    expect(markPaid(base(), treasurer, NOW).ok).toBe(false);
  });

  it("refuses an approved request missing the president step", () => {
    const r = base({ amount: 600, status: "approved", treasurer_approved_at: NOW, treasurer_approved_by: "t1" });
    expect(markPaid(r, treasurer, NOW)).toMatchObject({ ok: false, status: 409 });
  });

  it("keeps legacy approvals (no steps recorded) payable", () => {
    expect(markPaid(base({ amount: 600, status: "approved" }), treasurer, NOW).ok).toBe(true);
  });

  it("refuses paying your own", () => {
    expect(markPaid(base({ status: "approved", submitted_by: "t1" }), treasurer, NOW).ok).toBe(false);
  });
});

describe("sendBack", () => {
  it("clears approvals and needs a reason to reject", () => {
    expect(sendBack(base(), "rejected", "").ok).toBe(false);
    const r = sendBack(base({ treasurer_approved_at: NOW }), "needs_info", null);
    expect(r.ok && r.updates).toMatchObject({ status: "needs_info", treasurer_approved_at: null, president_approved_by: null });
    expect(sendBack(base({ status: "paid" }), "rejected", "x").ok).toBe(false);
  });
});

describe("nextStepLabel", () => {
  it("says what is still needed", () => {
    expect(nextStepLabel(base({ amount: 600 }))).toBe("Needs treasurer + president approval");
    expect(nextStepLabel(base({ receipt_url: null }))).toBe("Needs a receipt");
    expect(nextStepLabel(base({ status: "approved" }))).toBe("Ready to pay");
    expect(nextStepLabel(base({ status: "paid" }))).toBeNull();
  });
});

describe("budgetLineAllowed", () => {
  it("allows the chapter budget and the event's own budget only", () => {
    const reimb = { orgId: "o", eventId: "e1" };
    expect(budgetLineAllowed({ orgId: "o", budgetEventId: null, type: "expense" }, reimb)).toBe(true);
    expect(budgetLineAllowed({ orgId: "o", budgetEventId: "e1", type: "expense" }, reimb)).toBe(true);
    expect(budgetLineAllowed({ orgId: "o", budgetEventId: "e2", type: "expense" }, reimb)).toBe(false);
    expect(budgetLineAllowed({ orgId: "o", budgetEventId: null, type: "income" }, reimb)).toBe(false);
    expect(budgetLineAllowed({ orgId: "x", budgetEventId: null, type: "expense" }, reimb)).toBe(false);
    expect(budgetLineAllowed({ orgId: "o", budgetEventId: "e1", type: "expense" }, { orgId: "o", eventId: null })).toBe(false);
  });
});
