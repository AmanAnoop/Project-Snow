import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute } from "@/lib/api/org-route";
import { normalizePhone } from "@/lib/phone";
import { dispatchRides, matchIfDue } from "@/lib/rides/dispatch";
import { eventRoute, withLinks } from "@/lib/rides/officer";
import { createServiceClient } from "@/lib/supabase/server";
import { codeForEvent, hashRideSecret } from "@/lib/rides/tokens";

/** The night, for an officer. `rides` is null until rides are turned on for the event. */
export const GET = orgRoute(eventRoute, async ({ supabase, params }) => {
  const first = await supabase.rpc("ride_board", { p_event_id: params.eventId });
  if (first.error) throw first.error;
  if (!first.data) return NextResponse.json({ rides: null }, { headers: { "Cache-Control": "no-store" } });
  await matchIfDue(await createServiceClient(), params.eventId);
  const [board, crew, places] = await Promise.all([supabase.rpc("ride_board", { p_event_id: params.eventId }), supabase.rpc("ride_crew", { p_event_id: params.eventId }), supabase.rpc("ride_car_places", { p_event_id: params.eventId })]);
  if (board.error) throw board.error;
  if (crew.error) throw crew.error;
  return NextResponse.json({ rides: { ...withLinks(params.eventId, board.data), ...crew.data, places: places.data ?? [] } }, { headers: { "Cache-Control": "no-store" } });
});

/** Last call: on, or taken back. Nobody gets a message about it who didn't ask for a ride. */
export const PATCH = orgRoute({ ...eventRoute, body: z.object({ lastCall: z.boolean() }) }, async ({ supabase, params: { eventId }, body }) => {
  const { error } = await supabase.rpc("ride_last_call", { p_event_id: eventId, p_on: body.lastCall });
  if (error) throw error;
  await dispatchRides(await createServiceClient(), eventId);
  return NextResponse.json({ saved: true });
});

/** Turns rides on for the event, or changes the pickup point and who to call. */
export const PUT = orgRoute(
  {
    ...eventRoute,
    body: z.object({
      address: z.string().trim().min(3).max(300), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
      officerPhone: z.string().trim().max(40).nullish(), newCode: z.boolean().default(false),
    }),
  },
  async ({ supabase, params: { eventId }, body }) => {
    const phone = body.officerPhone ? normalizePhone(body.officerPhone) : null;
    if (body.officerPhone && !phone) return jsonError("Enter the officer's phone number with its area code.", 400);
    const now = await supabase.rpc("ride_board", { p_event_id: eventId });
    if (now.error) throw now.error;
    const version = ((now.data as { code_version?: number } | null)?.code_version ?? 0) + (body.newCode || !now.data ? 1 : 0);
    // Two events tonight could get the same code. The next one is free.
    for (let next = version; next < version + 5; next += 1) {
      const { error } = await supabase.rpc("ride_open_event", {
        p_event_id: eventId, p_address: body.address, p_lat: body.lat, p_lng: body.lng, p_officer_phone: phone, p_code_hash: hashRideSecret(codeForEvent(eventId, next)), p_code_version: next,
      });
      if (!error) return NextResponse.json({ saved: true });
      if (error.code !== "23505") throw error;
    }
    return jsonError("Couldn't make a code. Try again.", 503);
  },
);
