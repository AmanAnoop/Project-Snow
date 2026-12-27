import { NextResponse } from "next/server";
import { jsonError, orgRoute } from "@/lib/api/org-route";
import { eventRoute } from "@/lib/rides/officer";

/** Whether this event has rides, for its page and its risk checklist. Any active member. No rider or driver is in it. */
export const GET = orgRoute({ params: eventRoute.params, feature: eventRoute.feature, resolveOrgId: eventRoute.resolveOrgId }, async ({ supabase, params }) => {
  const { data, error } = await supabase.rpc("ride_summary", { p_event_id: params.eventId });
  if (error) throw error;
  return data ? NextResponse.json(data, { headers: { "Cache-Control": "no-store" } }) : jsonError("We couldn't find that.", 404);
});
