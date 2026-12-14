import { createServiceClient } from "@/lib/supabase/server";
import { applyBudgetSync, syncActiveOrgBudget } from "@/lib/budget-sync";

/**
 * Fire-and-forget budget sync after finance mutations (uses service role).
 * Pass `eventId` when the change belongs to an event, so that event's own
 * budget is refreshed too.
 */
export async function triggerBudgetSyncForOrg(orgId: string, actorId?: string, opts: { eventId?: string | null } = {}) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    const service = await createServiceClient();
    await syncActiveOrgBudget(service, orgId, actorId);
    if (opts.eventId) {
      const { data: eventBudget } = await service
        .from("budgets")
        .select("id")
        .eq("org_id", orgId)
        .eq("event_id", opts.eventId)
        .maybeSingle();
      if (eventBudget?.id) await applyBudgetSync(service, orgId, String(eventBudget.id), { actorId });
    }
  } catch (err) {
    console.error("[budget-auto-sync]", orgId, err);
  }
}
