import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";

export const POST = orgRoute(
  { body: z.object({ orgId: uuid, paymentId: uuid, lateFee: z.coerce.number().min(0).max(100_000) }), authorize: requires("manage_payments") },
  async ({ supabase, orgId, body }) => {
    const { data, error } = await supabase.from("payments").update({ late_fee: body.lateFee })
      .eq("id", body.paymentId).eq("org_id", orgId).select("id, late_fee").maybeSingle();
    if (error) throw error;
    if (!data) return jsonError("We couldn't find that charge.", 404);
    return NextResponse.json({ success: true, payment: data });
  },
);
