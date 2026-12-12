import { can, type RoleName } from "@/lib/permissions";

/** Same list as the database's `is_org_officer` (RLS for housing writes and payments). */
export const OFFICER_ROLES: readonly string[] = [
  "owner", "president", "vice_president", "treasurer", "secretary",
  "social_chair", "recruitment_chair", "risk_manager",
  "philanthropy_chair", "alumni_chair", "nme_chair",
  "standards_chair", "pr_chair", "advisor",
  "captain", "co_captain", "coach", "travel_coordinator",
  "equipment_manager", "safety_officer",
];

/** Rooms, assignments and rent: the housing permission or a finance officer. */
export function canManageHousing(role: string): boolean {
  return can(role as RoleName, "manage_housing") || ["vice_president", "treasurer"].includes(role);
}

/** Maintenance status: any officer (the house manager is usually one). */
export function canUpdateMaintenance(role: string): boolean {
  return OFFICER_ROLES.includes(role);
}
