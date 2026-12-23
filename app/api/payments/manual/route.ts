import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { createServiceClient } from "@/lib/supabase/server";

/** Logs cash, a check or another payment taken outside the app. Works with card payments off. */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      paymentId: uuid,
      amount: z.coerce.number().min(0.01).max(1_000_000),
      method: z.enum(["cash", "check", "venmo", "zelle", "other"]).default("cash"),
      notes: z.string().trim().max(1000).nullish(),
      /** Made by the form, so sending it twice logs one payment. */
      requestKey: uuid.optional(),
    }),
    authorize: requires("manage_payments"),
  },
  async ({ user, orgId, body }) => {
    const service = await createServiceClient();
    const { data, error } = await service.rpc("record_manual_payment", {
      p_org: orgId,
      p_payment: body.paymentId,
      p_amount_cents: Math.round(body.amount * 100),
      p_method: body.method,
      p_note: body.notes ?? null,
      p_request_key: body.requestKey ?? null,
      p_actor: user.id,
    });
    if (error) throw error;
    const result = data as { recorded: boolean; receipt_id: string; paid_amount: number; status: string };
    if (result.recorded) void triggerBudgetSyncForOrg(orgId, user.id);
    return NextResponse.json({ success: true, paidAmount: Number(result.paid_amount), status: result.status, receiptId: result.receipt_id });
  },
);
