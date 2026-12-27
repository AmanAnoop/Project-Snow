/** Same list as the database's `is_org_officer` (RLS for housing writes and payments). */
export const OFFICER_ROLES: readonly string[] = [
  "owner", "president", "vice_president", "treasurer", "secretary",
  "social_chair", "recruitment_chair", "risk_manager",
  "philanthropy_chair", "alumni_chair", "nme_chair",
  "standards_chair", "pr_chair", "advisor",
  "captain", "co_captain", "coach", "travel_coordinator",
  "equipment_manager", "safety_officer",
];

/** Any one of these handles repair requests: an officer role, or a seat such as House Manager (migration 360). */
export const REPAIR_PERMISSIONS = ["handle_repairs", "manage_housing"] as const;

/** Role-only version, for the to-do list, which only knows the role. */
export function canUpdateMaintenance(role: string): boolean {
  return OFFICER_ROLES.includes(role);
}
