import type { SupabaseClient } from "@supabase/supabase-js";
import { getMemberRole } from "@/lib/api-org-role";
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

/**
 * For routes that change a trip or anything on it. Looks up the trip's own
 * chapter (never the one sent with the request) and checks the person manages
 * travel there. The database rule (migration 153) checks the same thing.
 */
export async function tripManagerCheck(
  supabase: SupabaseClient,
  userId: string,
  tripId: string,
  orgIdFromRequest?: string | null,
): Promise<{ ok: true; orgId: string } | { ok: false; status: number; error: string }> {
  const { data: trip } = await supabase.from("greek_travel_trips").select("org_id").eq("id", tripId).maybeSingle();
  if (!trip?.org_id || (orgIdFromRequest && orgIdFromRequest !== trip.org_id)) {
    return { ok: false, status: 404, error: "We couldn't find that trip." };
  }
  const role = await getMemberRole(supabase, userId, String(trip.org_id));
  if (!canManageTrip(role)) return { ok: false, status: 403, error: "Only trip organizers can change this trip." };
  return { ok: true, orgId: String(trip.org_id) };
}
