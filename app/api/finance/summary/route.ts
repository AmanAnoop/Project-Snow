import { NextResponse } from "next/server";
import { orgRoute } from "@/lib/api/org-route";
import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { loadOrgMetrics } from "@/lib/metrics/org";

/**
 * Shared dues summary + per-member balances + chapter counts. RLS applies:
 * people who may see all dues get the chapter, a member only their own balance.
 * `scope` says which of the two this is, so a screen never calls one the other.
 */
export const GET = orgRoute({}, async ({ supabase, orgId }) => {
  const [finance, metrics, access] = await Promise.all([
    loadFinanceSnapshot(supabase, orgId),
    loadOrgMetrics(supabase, orgId),
    supabase.rpc("can_view_org_payments", { p_org_id: orgId }),
  ]);
  return NextResponse.json({ ...finance, metrics, scope: !access.error && access.data === true ? "chapter" : "own" });
});
