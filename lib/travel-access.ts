import type { SupabaseClient } from "@supabase/supabase-js";
import { can, type RoleName } from "@/lib/permissions";

/**
 * Who manages a Greek trip (roster, drivers, waiver, confirmations), checked
 * in the database: manage_travel or edit_roster through the person's role or
 * any seat they hold. The trip tables use the same rule (can_manage_org_travel).
 */
export async function managesTravel(supabase: SupabaseClient, orgId: string): Promise<boolean> {
  const [travel, roster] = await Promise.all([
    supabase.rpc("has_permission", { p_org_id: orgId, p_permission: "manage_travel" }),
    supabase.rpc("has_permission", { p_org_id: orgId, p_permission: "edit_roster" }),
  ]);
  return travel.data === true || roster.data === true;
}

/** Role-only version of the trip rule, for screens that only know the role. */
export function canManageTrip(role: RoleName | string | null | undefined): boolean {
  if (!role) return false;
  return can(role as RoleName, "manage_travel") || can(role as RoleName, "edit_roster");
}

/** Who manages forms (signers, reminders, exports). Same rule as /api/forms/remind. */
export function canManageForms(role: RoleName | string | null | undefined): boolean {
  if (!role) return false;
  return can(role as RoleName, "manage_org_settings") || can(role as RoleName, "manage_documents");
}

/** Role-only version, for the page. The routes ask the database for manage_study_hours. */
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
  _userId: string,
  tripId: string,
  orgIdFromRequest?: string | null,
): Promise<{ ok: true; orgId: string } | { ok: false; status: number; error: string }> {
  const { data: trip } = await supabase.from("greek_travel_trips").select("org_id").eq("id", tripId).maybeSingle();
  if (!trip?.org_id || (orgIdFromRequest && orgIdFromRequest !== trip.org_id)) {
    return { ok: false, status: 404, error: "We couldn't find that trip." };
  }
  if (!(await managesTravel(supabase, String(trip.org_id)))) return { ok: false, status: 403, error: "Only trip organizers can change this trip." };
  return { ok: true, orgId: String(trip.org_id) };
}
