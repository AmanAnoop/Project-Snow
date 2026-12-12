import { can, type RoleName } from "@/lib/permissions";

/** Who manages a Greek trip (roster, drivers, waiver, confirmations). Same rule as the trip page. */
export function canManageTrip(role: RoleName | string | null | undefined): boolean {
  if (!role) return false;
  return can(role as RoleName, "manage_travel") || can(role as RoleName, "edit_roster");
}

/** Who manages forms (signers, reminders, exports). Same rule as /api/forms/remind. */
export function canManageForms(role: RoleName | string | null | undefined): boolean {
  if (!role) return false;
  return can(role as RoleName, "manage_org_settings") || can(role as RoleName, "manage_documents");
}

/** Who manages study hours (goal, overrides, verification). */
export function canManageStudyHours(role: RoleName | string | null | undefined): boolean {
  if (!role) return false;
  return can(role as RoleName, "edit_roster");
}
