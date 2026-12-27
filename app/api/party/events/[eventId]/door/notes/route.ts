import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requirePermission } from "@/lib/api-org-role";
import { partyEvent } from "@/lib/party/route";

/** Why the door says "Ask an officer" about a guest. For whoever keeps the guest list by role or seat, never a one-night helper. */
export const GET = orgRoute({ ...partyEvent, query: z.object({ guest_id: uuid }) }, async ({ supabase, orgId, params, query }) => {
  const denied = await requirePermission(supabase, orgId, "manage_guest_lists");
  if (denied) return denied;
  const { data, error } = await supabase.rpc("guest_block_notes", { p_event_id: params.eventId, p_guest_id: query.guest_id });
  if (error) throw error;
  return NextResponse.json({ notes: ((data ?? []) as Array<{ name: string; reason: string; matched_by: string }>).map((n) => ({ name: n.name, reason: n.reason, onlyName: n.matched_by === "name" })) }, { headers: { "Cache-Control": "no-store" } });
});
