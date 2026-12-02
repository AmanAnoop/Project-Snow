import type { SupabaseClient } from "@supabase/supabase-js";
import { isPlatformAdminEmail } from "@/lib/platform-admin";

export async function requirePlatformAdmin(
  supabase: SupabaseClient,
): Promise<{ ok: true; email: string } | { ok: false; status: number; error: string }> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  // The allowlist is by email, so the address must be one the user has proven they own.
  if (!user.email_confirmed_at) {
    return { ok: false, status: 403, error: "Forbidden" };
  }
  if (!isPlatformAdminEmail(user.email)) {
    return { ok: false, status: 403, error: "Forbidden" };
  }
  return { ok: true, email: user.email };
}
