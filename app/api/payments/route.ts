import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { requires } from "@/lib/finance-permissions";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { lateFeeDue } from "@/lib/payment-checkout";
import { chargeActiveMembers, countMembersToCharge, justChargedMessage } from "@/lib/payments/charges";
import { fetchAllRows } from "@/lib/supabase/paging";
import { createServiceClient } from "@/lib/supabase/server";

const emptyIsNone = (v: unknown) => (v === "" || v === null ? undefined : v);

/** Charges every active member. */
export const POST = orgRoute(
  {
    body: z.object({
      orgId: uuid,
      title: z.string().trim().min(1).max(200),
      amount: z.coerce.number().min(0.01).max(1_000_000),
      category: z.string().trim().min(1).max(60).default("dues"),
      dueDate: z.preprocess(emptyIsNone, z.string().date().optional()),
      lateFee: z.preprocess(emptyIsNone, z.coerce.number().min(0).max(100_000).default(0)),
      recurring: z.boolean().default(false),
      recurringInterval: z.enum(["weekly", "monthly", "semesterly", "annually"]).default("semesterly"),
      requestKey: uuid.optional(),
      /** Only count who would be charged. */
      preview: z.boolean().default(false),
      /** The number that was shown. A different one now charges nobody. */
      expectedCount: z.number().int().min(0).optional(),
      /** The charge the person was told was just made. They want this one too. */
      againAfter: uuid.optional(),
    }),
    authorize: requires("manage_payments"),
  },
  async ({ supabase, user, orgId, body }) => {
    const service = await createServiceClient();
    if (body.preview) return NextResponse.json({ members: await countMembersToCharge(service, orgId) });
    const charged = await chargeActiveMembers(supabase, { ...body, orgId });
    if (charged.result === "just_charged") return jsonError(justChargedMessage(body), 409, { justCharged: charged.item_id });
    if (charged.result === "count_changed") {
      return jsonError(`This now charges ${charged.members} ${charged.members === 1 ? "member" : "members"}. Check and try again.`, 409, { members: charged.members });
    }
    const { item, members: membersCharged } = charged;
    const repeated = charged.result === "repeated";
    if (!repeated) {
      const { error } = await service.from("audit_logs").insert({
        org_id: orgId,
        actor_id: user.id,
        action: "charge_created",
        resource_type: "payment_items",
        resource_id: item.id,
        metadata: { title: body.title, amount: body.amount, category: body.category, members_charged: membersCharged },
      });
      if (error) throw error;
      void triggerBudgetSyncForOrg(orgId, user.id);
    }
    return NextResponse.json({ success: true, item, membersCharged }, { status: repeated ? 200 : 201 });
  },
);

interface ChargeRow {
  id: string;
  amount: number;
  paid_amount: number;
  status: string;
  due_date: string | null;
  late_fee: number;
}

/**
 * Charges this person may see, from the masked view: people who only look at
 * dues never get the parent link, notes, receipts or payment ids.
 */
export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
  const [charges, bank, timeZone] = await Promise.all([
    fetchAllRows<ChargeRow>(() => supabase.from("payment_charges")
      .select("*, payment_items(title, category, event_id), member_profiles(full_name, email, profile_photo_url)").eq("org_id", orgId)),
    fetchAllRows<{ id: string; payment_id: string | null }>(() => supabase.from("payment_checkouts")
      .select("id, payment_id").eq("org_id", orgId).eq("status", "processing")),
    loadOrgTimeZone(supabase, orgId),
  ]);
  if (charges.error) throw charges.error;
  if (bank.error) throw bank.error;

  const processing = new Set(bank.data.map((c) => c.payment_id));
  const rows = charges.data
    // Same rule as the payment page: the late fee shows only when it would be charged.
    .map((row) => ({ ...row, late_fee: lateFeeDue(row, timeZone) > 0 ? row.late_fee : 0, processing: processing.has(row.id) }))
    .sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999"));
  return NextResponse.json(rows);
});
