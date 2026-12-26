import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import type { Permission } from "@/lib/permissions";

/**
 * True when the signed-in person holds any of these permissions in the
 * chapter, through their role or any seat they hold (has_permission, from the
 * shared permission foundation). Null when the check itself failed.
 */
export async function hasAnyPermission(
  supabase: SupabaseClient,
  orgId: string,
  permissions: readonly Permission[],
): Promise<boolean | null> {
  const answers = await Promise.all(
    permissions.map((permission) =>
      supabase.rpc("has_permission", { p_org_id: orgId, p_permission: permission }),
    ),
  );
  if (answers.some((answer) => answer.error)) return null;
  return answers.some((answer) => answer.data === true);
}

/** Refuses with a plain sentence unless the person holds one of these permissions. */
export async function requireAnyPermission(
  supabase: SupabaseClient,
  orgId: string,
  permissions: readonly Permission[],
): Promise<NextResponse | null> {
  const allowed = await hasAnyPermission(supabase, orgId, permissions);
  if (allowed === null) return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
  if (allowed) return null;
  return NextResponse.json({ error: "You don't have permission to do this." }, { status: 403 });
}
