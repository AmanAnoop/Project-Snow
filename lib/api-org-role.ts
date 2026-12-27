import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { can, type Permission, type RoleName } from "@/lib/permissions";

export async function getMemberRole(
  supabase: SupabaseClient,
  userId: string,
  orgId: string,
): Promise<RoleName | null> {
  const { data } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .not("status", "in", "(removed,pending_invite,suspended)")
    .maybeSingle();
  return (data?.role as RoleName) ?? null;
}

export function forbidUnless(
  role: RoleName | null,
  permission: Permission,
): NextResponse | null {
  if (!role || !can(role, permission)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  return null;
}

/** Evaluate the signed-in caller's current role and seats through the database. */
export async function requirePermission(
  supabase: SupabaseClient,
  orgId: string,
  permission: Permission,
): Promise<NextResponse | null> {
  const { data, error } = await supabase.rpc("has_permission", {
    p_org_id: orgId,
    p_permission: permission,
  });
  if (error) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
  if (data === true) return null;
  return NextResponse.json({ error: "You don't have permission to do this." }, { status: 403 });
}

/** Like requirePermission, for work that more than one permission covers: any one of them is enough. */
export async function requireAnyPermission(
  supabase: SupabaseClient,
  orgId: string,
  permissions: readonly [Permission, ...Permission[]],
): Promise<NextResponse | null> {
  const answers = await Promise.all(permissions.map((p) => requirePermission(supabase, orgId, p)));
  if (answers.includes(null)) return null;
  // "Couldn't check" comes before "not allowed": one of the checks may have been the yes.
  return answers.find((a) => a?.status === 503) ?? answers[0];
}

export async function requireEventPermission(
  supabase: SupabaseClient,
  eventId: string,
  permission: Permission,
): Promise<NextResponse | null> {
  const { data, error } = await supabase.rpc("has_event_permission", {
    p_event_id: eventId,
    p_permission: permission,
  });
  if (error) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
  if (data === true) return null;
  return NextResponse.json({ error: "You don't have permission to do this." }, { status: 403 });
}
