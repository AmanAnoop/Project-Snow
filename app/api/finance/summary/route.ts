import { NextResponse } from "next/server";
import { orgRoute } from "@/lib/api/org-route";
import { loadFinanceSnapshot } from "@/lib/metrics/finance";
import { loadOrgMetrics } from "@/lib/metrics/org";

/**
 * Shared dues summary + per-member balances + chapter counts. RLS applies:
 * an officer gets the chapter, a member gets only their own balance.
 */
export const GET = orgRoute({}, async ({ supabase, orgId }) => {
  const [finance, metrics] = await Promise.all([
    loadFinanceSnapshot(supabase, orgId),
    loadOrgMetrics(supabase, orgId),
  ]);
  return NextResponse.json({ ...finance, metrics });
});
