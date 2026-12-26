import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/api-org-role";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { latestRehearsal } from "@/lib/payments/checkout";
import { loadCardPaymentStatus } from "@/lib/payments/switch";
import { createServiceClient } from "@/lib/supabase/server";

/** Whether card payments work here. Officers also see the setup steps. */
export const GET = orgRoute({ query: z.object({ org_id: uuid }) }, async ({ supabase, orgId }) => {
  const status = await loadCardPaymentStatus(orgId);
  const forEveryone = { canPay: status.canPay, mode: status.mode, step: status.step, reason: status.reason };
  if (await requirePermission(supabase, orgId, "manage_payments")) return NextResponse.json(forEveryone);
  const rehearsal = await latestRehearsal(await createServiceClient(), orgId);
  return NextResponse.json({
    ...forEveryone,
    platformMode: status.platformMode,
    chapterMode: status.chapterMode,
    hasAccount: Boolean(status.accountId),
    canRehearse: status.canRehearse,
    rehearsalPassed: status.rehearsalPassed,
    rehearsal: rehearsal && rehearsal.account_id === status.accountId
      ? { status: rehearsal.status, refunded: Boolean(rehearsal.refunded_at), refundPending: Boolean(rehearsal.refund_id && !rehearsal.refunded_at) }
      : null,
  });
});
