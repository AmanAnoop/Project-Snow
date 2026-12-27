import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute } from "@/lib/api/org-route";
import { requireEventPermission } from "@/lib/api-org-role";
import { partyEvent } from "@/lib/party/route";

/** Who may bring guests, how many, until when, and how many fit. For whoever keeps the guest list; the database checks again. */
export const PUT = orgRoute(
  { ...partyEvent, body: z.object({
    guestsPerMember: z.number().int().min(0).max(20),
    whoMayBring: z.enum(["members", "officers", "nobody"]),
    closesAt: z.string().datetime({ offset: true }).nullable(),
    capacity: z.number().int().min(1).max(100_000).nullable(),
    hostInsideFirst: z.boolean(),
  }) },
  async ({ supabase, orgId, params, body }) => {
    const denied = await requireEventPermission(supabase, params.eventId, "manage_guest_lists");
    if (denied) return denied;
    const { error } = await supabase.from("event_guest_settings").upsert({
      event_id: params.eventId, org_id: orgId, guests_per_member: body.guestsPerMember, who_may_bring: body.whoMayBring,
      closes_at: body.closesAt, capacity: body.capacity, host_inside_first: body.hostInsideFirst,
    }, { onConflict: "event_id" });
    if (error) throw error;
    return NextResponse.json({ ok: true });
  },
);
