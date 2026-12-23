import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";

/** Receipts for one charge. The database shows them to finance officers and the member who paid. */
export const GET = orgRoute({ query: z.object({ org_id: uuid, payment_id: uuid }) }, async ({ supabase, orgId, query }) => {
  const { data, error } = await supabase.from("payment_receipts")
    .select("id, receipt_number, kind, status, method, mode, amount_cents, created_at")
    .eq("org_id", orgId).eq("payment_id", query.payment_id).order("created_at", { ascending: false }).limit(200);
  if (error) throw error;
  return NextResponse.json(data ?? []);
});
