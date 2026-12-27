import { NextResponse } from "next/server";
import { jsonError, orgRoute } from "@/lib/api/org-route";
import { requireAnyPermission } from "@/lib/api-org-role";
import { partyEvent } from "@/lib/party/route";

/** Readiness, the night so far and the report, for people who manage events or keep the guest list. The database checks again. */
export const GET = orgRoute(partyEvent, async ({ supabase, orgId, params }) => {
  const denied = await requireAnyPermission(supabase, orgId, ["manage_events", "manage_guest_lists"]);
  if (denied) return denied;
  const [ready, report] = await Promise.all(["party_ready", "party_report"].map((fn) => supabase.rpc(fn, { p_event_id: params.eventId })));
  if (ready.error) throw ready.error;
  if (report.error) throw report.error;
  if (!ready.data) return jsonError("We couldn't find that event.", 404);
  return NextResponse.json({ ready: ready.data, report: report.data }, { headers: { "Cache-Control": "no-store" } });
});
