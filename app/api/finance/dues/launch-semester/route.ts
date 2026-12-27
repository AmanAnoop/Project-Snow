import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { chargeActiveMembers, justChargedMessage } from "@/lib/payments/charges";
import { createServiceClient } from "@/lib/supabase/server";

/** Charges semester dues. Works with card payments off: members can pay by cash or check. */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      amount: z.coerce.number().min(0.01).max(1_000_000),
      dueDate: z.string().date().optional(),
      title: z.string().trim().min(1).max(200).default("Semester dues"),
      lateFee: z.coerce.number().min(0).max(100_000).default(0),
      requestKey: uuid.optional(),
    }),
    authorize: requires("manage_payments"),
  },
  async ({ supabase, user, orgId, body }) => {
    const service = await createServiceClient();
    const charged = await chargeActiveMembers(supabase, { ...body, orgId, category: "dues" });
    if (charged.result === "just_charged") return jsonError(justChargedMessage(body), 409);
    if (charged.result === "count_changed") throw new Error("charge_members compared a count that wasn't sent");
    const { item, members: membersCharged } = charged;
    const repeated = charged.result === "repeated";
    if (!repeated) {
      const { error } = await service.from("finance_org_settings").upsert({
        org_id: orgId, semester_dues_amount: body.amount, semester_dues_due_date: body.dueDate ?? null, updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      const logged = await service.from("audit_logs").insert({
        org_id: orgId, actor_id: user.id, action: "semester_dues_launched", resource_type: "payment_items", resource_id: item.id,
        metadata: { title: body.title, amount: body.amount, members: membersCharged },
      });
      if (logged.error) throw logged.error;
      void triggerBudgetSyncForOrg(orgId, user.id);
    }
    return NextResponse.json({ success: true, paymentItemId: item.id, membersCharged }, { status: repeated ? 200 : 201 });
  },
);
