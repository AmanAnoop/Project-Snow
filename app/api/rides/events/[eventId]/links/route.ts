import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { eventRoute, rideLinkUrl } from "@/lib/rides/officer";
import { hashRideSecret, tokenForLink } from "@/lib/rides/tokens";

/** Makes a link. `id` comes from the screen, so the same tap sent twice makes one link. */
export const POST = orgRoute(
  { ...eventRoute, body: z.object({ id: uuid, label: z.string().trim().min(1).max(80), riderLimit: z.number().int().min(1).max(1000).nullish(),
    /** group: totals for the group whose rider link is `countsLinkId`. driver: someone from another group offers to drive. */
    kind: z.enum(["rider", "group", "driver"]).default("rider"), countsLinkId: uuid.nullish(),
  }).refine((b) => (b.kind === "group") === Boolean(b.countsLinkId)) },
  async ({ supabase, params, body }) => {
    const { error } = await supabase.rpc("ride_create_link", {
      p_event_id: params.eventId, p_link_id: body.id, p_kind: body.kind, p_label: body.label, p_token_hash: hashRideSecret(tokenForLink(body.id)), p_rider_limit: body.riderLimit ?? null, p_counts_link_id: body.countsLinkId ?? null,
    });
    if (error) throw error;
    return NextResponse.json({ id: body.id, url: rideLinkUrl(body.kind, body.id) }, { status: 201 });
  },
);

/** Turns a link off. Rides already asked for with it carry on. */
export const DELETE = orgRoute({ ...eventRoute, body: z.object({ id: uuid }) }, async ({ supabase, body }) => {
  const { error } = await supabase.rpc("ride_revoke_link", { p_link_id: body.id });
  if (error) throw error;
  return NextResponse.json({ off: true });
});
