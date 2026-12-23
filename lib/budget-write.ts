import type { SupabaseClient } from "@supabase/supabase-js";
import { requirePermission } from "@/lib/api-org-role";
import { createClient, createServiceClient } from "@/lib/supabase/server";

/** Verify manage_budget, then return a client for budget mutations. */
export async function budgetWriteClient(
  orgId: string,
): Promise<
  | { ok: true; db: SupabaseClient }
  | { ok: false; response: Response }
> {
  const auth = await createClient();
  const denied = await requirePermission(auth, orgId, "manage_budget");
  if (denied) return { ok: false, response: denied };

  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const db = await createServiceClient();
    return { ok: true, db };
  }

  return { ok: true, db: auth };
}
