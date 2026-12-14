/**
 * Kept for older imports. The approval rules live in
 * `lib/reimbursement-routing.ts` (shared with the API and migration 087).
 */
import { DEFAULT_EXEC_THRESHOLD, thresholdOf, type RoutableReimbursement } from "@/lib/reimbursement-routing";

export const DEFAULT_REIMBURSEMENT_THRESHOLD = DEFAULT_EXEC_THRESHOLD;

export function reimbursementThreshold(reimb: Pick<RoutableReimbursement, "approval_threshold">): number {
  return thresholdOf(reimb);
}

export function needsPresidentApproval(reimb: Pick<RoutableReimbursement, "amount" | "approval_threshold">): boolean {
  return Number(reimb.amount) > thresholdOf(reimb);
}
