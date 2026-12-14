/**
 * Reimbursement approval routing — the one rule the API, the page and the
 * database trigger (migration 087, `reimbursements_enforce_routing`) share.
 *
 *   amount <= threshold  → treasurer approval is enough
 *   amount >  threshold  → treasurer AND president (or owner) approval
 *
 * The threshold is the chapter setting `organizations.settings.
 * reimbursement_exec_threshold` (default 250), copied onto the request
 * (`approval_threshold`) when it is submitted, so changing the setting never
 * re-routes requests already in flight.
 *
 * Every approval also needs: a receipt on file, an approver who is not the
 * requester, and (above the threshold) two different people. A request is
 * paid only from `approved`, which is only reached when every required
 * approval is recorded.
 */

export const DEFAULT_EXEC_THRESHOLD = 250;

export type ApprovalStep = "treasurer" | "president";

/** Roles that can give the treasurer approval (finance officers). */
export const TREASURER_APPROVAL_ROLES = ["owner", "president", "vice_president", "treasurer"] as const;
/** Roles that can give the president approval. */
export const PRESIDENT_APPROVAL_ROLES = ["owner", "president"] as const;

export interface RoutableReimbursement {
  amount: number | string;
  status: string;
  submitted_by?: string | null;
  receipt_url?: string | null;
  approval_threshold?: number | string | null;
  treasurer_approved_at?: string | null;
  treasurer_approved_by?: string | null;
  president_approved_at?: string | null;
  president_approved_by?: string | null;
}

export interface Actor {
  userId: string;
  role: string;
}

export type RoutingResult =
  | { ok: true; updates: Record<string, unknown>; message: string }
  | { ok: false; error: string; status: number };

/** Read the chapter threshold from `organizations.settings`. */
export function thresholdFromSettings(settings: unknown): number {
  const raw = (settings as Record<string, unknown> | null | undefined)?.reimbursement_exec_threshold;
  const n = Number(raw);
  return raw != null && raw !== "" && Number.isFinite(n) && n >= 0 ? n : DEFAULT_EXEC_THRESHOLD;
}

export function thresholdOf(r: Pick<RoutableReimbursement, "approval_threshold">): number {
  const t = r.approval_threshold;
  const n = Number(t);
  return t != null && t !== "" && Number.isFinite(n) ? n : DEFAULT_EXEC_THRESHOLD;
}

export function requiredApprovals(r: Pick<RoutableReimbursement, "amount" | "approval_threshold">): ApprovalStep[] {
  return Number(r.amount) > thresholdOf(r) ? ["treasurer", "president"] : ["treasurer"];
}

export function hasReceipt(r: Pick<RoutableReimbursement, "receipt_url">): boolean {
  return typeof r.receipt_url === "string" && r.receipt_url.trim().length > 0;
}

export interface ApprovalState {
  required: ApprovalStep[];
  given: Record<ApprovalStep, { at: string | null; by: string | null }>;
  missing: ApprovalStep[];
  /** All required approvals are recorded. */
  complete: boolean;
}

export function approvalState(r: RoutableReimbursement): ApprovalState {
  const required = requiredApprovals(r);
  const given = {
    treasurer: { at: r.treasurer_approved_at ?? null, by: r.treasurer_approved_by ?? null },
    president: { at: r.president_approved_at ?? null, by: r.president_approved_by ?? null },
  };
  const missing = required.filter((s) => !given[s].at);
  return { required, given, missing, complete: missing.length === 0 };
}

export const STEP_LABEL: Record<ApprovalStep, string> = {
  treasurer: "Treasurer",
  president: "President",
};

/** Short "what's still needed" text for a row. */
export function nextStepLabel(r: RoutableReimbursement): string | null {
  if (r.status === "paid" || r.status === "rejected") return null;
  if (r.status === "approved") return "Ready to pay";
  if (r.status === "needs_info") return "Waiting on the requester";
  const state = approvalState(r);
  if (!hasReceipt(r)) return "Needs a receipt";
  if (state.missing.length === 0) return "Ready to approve";
  return `Needs ${state.missing.map((s) => STEP_LABEL[s].toLowerCase()).join(" + ")} approval`;
}

function roleCanGive(step: ApprovalStep, role: string): boolean {
  const roles: readonly string[] = step === "president" ? PRESIDENT_APPROVAL_ROLES : TREASURER_APPROVAL_ROLES;
  return roles.includes(role);
}

/** Which steps this person could give right now (for showing buttons). */
export function stepsAvailableTo(r: RoutableReimbursement, actor: Actor): ApprovalStep[] {
  return approvalState(r).missing.filter((s) => approve(r, s, actor).ok);
}

/** Record one approval. Moves the request to `approved` once every required step is in. */
export function approve(
  r: RoutableReimbursement,
  step: ApprovalStep,
  actor: Actor,
  nowIso: string = new Date().toISOString(),
): RoutingResult {
  if (r.status !== "submitted") {
    return { ok: false, status: 409, error: `This request is ${r.status.replace(/_/g, " ")}; only submitted requests can be approved.` };
  }
  if (r.submitted_by && r.submitted_by === actor.userId) {
    return { ok: false, status: 403, error: "You can't approve your own reimbursement. Another officer has to approve it." };
  }
  if (!hasReceipt(r)) {
    return { ok: false, status: 400, error: "Add a receipt before approving. Ask the requester to attach one (Need info)." };
  }
  if (!roleCanGive(step, actor.role)) {
    return {
      ok: false,
      status: 403,
      error: step === "president"
        ? "President approval must come from the president or the chapter owner."
        : "Treasurer approval must come from the treasurer, president, vice president or owner.",
    };
  }
  const state = approvalState(r);
  if (!state.required.includes(step)) {
    return { ok: false, status: 400, error: `President approval isn't needed at or below $${thresholdOf(r)}.` };
  }
  if (state.given[step].at) {
    return { ok: false, status: 409, error: `${STEP_LABEL[step]} approval is already recorded.` };
  }
  const other: ApprovalStep = step === "treasurer" ? "president" : "treasurer";
  if (state.given[other].by && state.given[other].by === actor.userId) {
    return { ok: false, status: 403, error: `You already gave the ${STEP_LABEL[other].toLowerCase()} approval. A different person has to give this one.` };
  }

  const updates: Record<string, unknown> = {
    [`${step}_approved_at`]: nowIso,
    [`${step}_approved_by`]: actor.userId,
  };
  const remaining = state.missing.filter((s) => s !== step);
  if (remaining.length === 0) {
    updates.status = "approved";
    updates.reviewed_by = actor.userId;
    updates.reviewed_at = nowIso;
    return { ok: true, updates, message: "Approved — ready to pay" };
  }
  return {
    ok: true,
    updates,
    message: `${STEP_LABEL[step]} approved — still needs ${remaining.map((s) => STEP_LABEL[s].toLowerCase()).join(" + ")} approval`,
  };
}

/** Mark paid: only from `approved`, with every required approval on file. */
export function markPaid(r: RoutableReimbursement, actor: Actor, nowIso: string = new Date().toISOString()): RoutingResult {
  if (r.status !== "approved") {
    return { ok: false, status: 409, error: "Only approved requests can be marked paid." };
  }
  if (r.submitted_by && r.submitted_by === actor.userId) {
    return { ok: false, status: 403, error: "You can't mark your own reimbursement paid." };
  }
  // Requests approved before routing existed have no recorded steps; their
  // approval stands. Anything with a partial record must be complete.
  const state = approvalState(r);
  const anyRecorded = Boolean(r.treasurer_approved_at || r.president_approved_at);
  if (anyRecorded && !state.complete) {
    return { ok: false, status: 409, error: `Still needs ${state.missing.map((s) => STEP_LABEL[s].toLowerCase()).join(" + ")} approval before it can be paid.` };
  }
  return { ok: true, updates: { status: "paid", paid_at: nowIso }, message: "Marked paid" };
}

/** Send back (needs info) or reject. Clears approvals so a changed request is approved again. */
export function sendBack(
  r: RoutableReimbursement,
  status: "needs_info" | "rejected",
  reason: string | null | undefined,
): RoutingResult {
  if (r.status === "paid") return { ok: false, status: 409, error: "This request is already paid." };
  if (status === "rejected" && !reason?.trim()) {
    return { ok: false, status: 400, error: "Add a short reason for the requester." };
  }
  return {
    ok: true,
    updates: {
      status,
      rejection_reason: reason?.trim() || null,
      treasurer_approved_at: null,
      treasurer_approved_by: null,
      president_approved_at: null,
      president_approved_by: null,
      reviewed_by: null,
      reviewed_at: null,
    },
    message: status === "rejected" ? "Rejected" : "Sent back for more information",
  };
}

export interface BudgetLineForRouting {
  orgId: string;
  budgetEventId: string | null;
  type: string;
}

/**
 * A reimbursement can be filed against an expense line of its event's budget,
 * or of the chapter budget (a budget with no event). Never another event's.
 */
export function budgetLineAllowed(
  line: BudgetLineForRouting,
  reimb: { orgId: string; eventId: string | null },
): boolean {
  if (line.orgId !== reimb.orgId) return false;
  if (line.type !== "expense") return false;
  if (line.budgetEventId == null) return true;
  return reimb.eventId != null && line.budgetEventId === reimb.eventId;
}
