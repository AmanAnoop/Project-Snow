import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requirePermission } from "@/lib/api-org-role";
import { processDueScheduledMessages } from "@/lib/scheduled-comms";
import { createServiceClient } from "@/lib/supabase/server";

/** Room for the first batch of a send; the scheduled job does the rest. */
export const maxDuration = 60;

/**
 * Lets an officer who sends chapter messages push their own chapter's due
 * messages along without waiting for the 15-minute job. Only that chapter's
 * messages are touched.
 */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid }) },
  async ({ supabase, orgId }) => {
    const denied = await requirePermission(supabase, orgId, "send_mass_texts");
    if (denied) return denied;
    const service = await createServiceClient();
    const result = await processDueScheduledMessages(service, { orgId, respectQuietHours: true, timeBudgetMs: 15_000 });
    return NextResponse.json({ processed: result.processed, skipped: result.skipped, problems: result.errors.length });
  },
);
