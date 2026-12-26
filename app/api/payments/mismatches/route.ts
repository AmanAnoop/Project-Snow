import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";

/** What the nightly comparison found, newest first. */
export const GET = orgRoute({ query: z.object({ org_id: uuid }), authorize: requires("manage_payments") }, async ({ supabase, orgId }) => {
  const { data, error } = await supabase.from("payment_mismatches")
    .select("id, mismatch_key, detail, first_seen_at, last_seen_at").eq("org_id", orgId).is("resolved_at", null)
    .order("last_seen_at", { ascending: false }).limit(50);
  if (error) throw error;
  return NextResponse.json((data ?? []).map((m) => {
    const [kind, ref] = String(m.mismatch_key).split(":");
    // These can be settled by asking the provider again.
    return { id: m.id, detail: m.detail, lastSeenAt: m.last_seen_at, checkoutRef: ["unrecorded", "failed", "overpaid"].includes(kind) ? ref : null };
  }));
});
