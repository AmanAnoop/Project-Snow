import { can, type RoleName } from "@/lib/permissions";

const FINANCE_ROLES: RoleName[] = ["owner", "president", "vice_president", "treasurer"];

/** President-level sign-off (e.g. high reimbursement amounts). */
export const EXECUTIVE_APPROVAL_ROLES: RoleName[] = ["owner", "president", "vice_president"];

export function isFinanceOfficerRole(role: string | null | undefined): boolean {
  return FINANCE_ROLES.includes(role as RoleName);
}

/** Same access as the budget page: finance officers and the advisor. */
export function canViewFinancePage(role: string | null | undefined): boolean {
  if (!role) return false;
  const r = role as RoleName;
  return (
    isFinanceOfficerRole(r) ||
    can(r, "manage_budget") ||
    can(r, "view_payments") ||
    can(r, "manage_payments")
  );
}

export function canManageStripeConnect(role: string | null | undefined): boolean {
  return isFinanceOfficerRole(role) || role === "advisor";
}
