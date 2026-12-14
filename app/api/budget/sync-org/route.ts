import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { triggerBudgetSyncForOrg } from "@/lib/budget-auto-sync";

/** Sync the org's latest budget after client-side finance mutations. */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid }) },
  async ({ user, orgId }) => {
    await triggerBudgetSyncForOrg(orgId, user.id);
    return NextResponse.json({ success: true });
  },
);
