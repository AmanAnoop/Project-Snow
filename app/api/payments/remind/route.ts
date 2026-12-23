import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { DEFAULT_REMINDER, planReminders, sendReminders } from "@/lib/payments/reminders";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Dues reminders. Ask with `preview: true` for the exact number of people
 * first, then send with that number as `expectedCount`.
 */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      preview: z.boolean().default(false),
      expectedCount: z.number().int().min(0).optional(),
      body: z.string().trim().max(2000).optional(),
      audience: z.enum(["all_members", "all_unpaid", "unpaid_only", "overdue_only", "individual"]).default("all_unpaid"),
      memberIds: z.array(z.string().min(1).max(100)).max(2000).optional(),
      memberMessages: z.record(z.string().max(100), z.string().max(2000)).optional(),
      sendVia: z.enum(["in_app", "email", "sms", "both", "all"]).default("both"),
      includeHardship: z.boolean().default(true),
      includePaymentPlans: z.boolean().default(true),
    }),
    authorize: requires("manage_payments"),
  },
  async ({ supabase, user, orgId, body }) => {
    const service = await createServiceClient();
    const plan = await planReminders(supabase, service, orgId, body);
    const { recipients, ...counts } = plan;
    if (body.preview) return NextResponse.json(counts);

    if (body.expectedCount === undefined) return jsonError("Check how many people this goes to before sending.", 400);
    if (body.expectedCount !== plan.people) {
      return jsonError(`This now goes to ${plan.people} ${plan.people === 1 ? "person" : "people"}. Check and send again.`, 409, counts);
    }
    if (plan.people === 0) return jsonError("There is nobody to remind.", 400);

    const template = body.body || DEFAULT_REMINDER;
    const ids = new Set(recipients.map((r) => r.memberId));
    const perMember = Object.fromEntries(Object.entries(body.memberMessages ?? {}).filter(([id]) => ids.has(id)));
    // Written down first: if this can't be saved, nothing goes out.
    const { error } = await service.from("audit_logs").insert({
      org_id: orgId,
      actor_id: user.id,
      action: "payment_reminders_sent",
      resource_type: "payments",
      metadata: {
        count: plan.people,
        audience: body.audience,
        send_via: body.sendVia,
        message: template,
        member_messages: perMember,
        member_ids: [...ids],
      },
    });
    if (error) throw error;

    const sent = await sendReminders(service, orgId, plan, { template, perMember });
    const reminded = plan.people - sent.notReached;
    return NextResponse.json({
      reminded,
      ...sent,
      message: sent.notReached > 0
        ? `Reminded ${reminded} of ${plan.people} people. ${sent.notReached} could not be reached.`
        : `Reminded ${reminded} ${reminded === 1 ? "person" : "people"}.`,
    });
  },
);
