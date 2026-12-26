import "server-only";

import type { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requirePermission } from "@/lib/api-org-role";
import type { Permission } from "@/lib/permissions";

/**
 * Allowed when the signed-in person has any one of these: returns null.
 * Otherwise the answer to send: 403, or 503 when it could not be checked.
 */
export async function requireAnyPermission(supabase: SupabaseClient, orgId: string, ...permissions: Permission[]): Promise<NextResponse | null> {
  const answers = await Promise.all(permissions.map((permission) => requirePermission(supabase, orgId, permission)));
  if (answers.includes(null)) return null;
  return answers.find((answer) => answer?.status === 503) ?? answers[0];
}

/** For `authorize` in `orgRoute`: asks the database instead of the role list. */
export function requires(...permissions: Permission[]) {
  return async ({ supabase, orgId }: { supabase: SupabaseClient; orgId: string }): Promise<boolean | string> => {
    const denied = await requireAnyPermission(supabase, orgId, ...permissions);
    if (!denied) return true;
    return denied.status === 503 ? "Couldn't check your access. Try again." : false;
  };
}
