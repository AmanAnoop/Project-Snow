import "server-only";

import { z } from "zod";
import { jsonError, uuid } from "@/lib/api/org-route";
import { clientAddress, limitKey, limitSpent } from "@/lib/rate-limit";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { hashRideSecret, readCode } from "@/lib/rides/tokens";

/** How someone got here: a link, the 6-character code, or a member's own event. Sent in the body, never in an address. */
export const rideToken = z.string().regex(/^[\w-]{43}$/);
export const rideDoor = {
  token: rideToken.optional(),
  code: z.string().max(12).refine((code) => readCode(code) !== null).optional(),
  eventId: uuid.optional(),
};
export const oneDoor = (body: { token?: string; code?: string; eventId?: string }) => [body.token, body.code, body.eventId].filter(Boolean).length === 1;

export interface OpenRideEvent {
  event_id: string;
  link_id: string | null;
  org_id: string;
  event_title: string;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  officer_phone: string | null;
  last_call: boolean;
  most_seats: number | null;
}

/**
 * A code is short enough to guess, so wrong ones are counted for each network.
 * Right ones aren't: a whole party shares one address on the internet, and
 * every search and map on the way to a ride sends the code again.
 */
const WRONG_CODES = { limit: 60, windowMs: 10 * 60_000 };

const CLOSED = "This ride link isn't open. Ask at the door for the code, or call the officer.";

/** The event behind it, or the answer to send. Opening changes nothing. */
export async function openRideEvent(request: Request, door: { token?: string; code?: string; eventId?: string }): Promise<{ event: OpenRideEvent; userId: string | null } | Response> {
  // Signing in is never needed. It only opens a member's own event without a link.
  const { data } = await (await createClient()).auth.getUser();
  const userId = data.user?.id ?? null;
  if (door.eventId && !userId) return jsonError(CLOSED, 404);

  const service = await createServiceClient();
  if (door.code) {
    const spent = await limitSpent("ride-code", clientAddress(request), WRONG_CODES, async (key) => {
      const { data: hits, error } = await service.rpc("ride_wrong_codes", { p_key: key });
      return error ? null : Number(hits ?? 0);
    });
    if (spent) return spent;
  }
  const { data: event, error } = await service.rpc("ride_open", {
    p_link_hash: door.token ? hashRideSecret(door.token) : null,
    p_code_hash: door.code ? hashRideSecret(readCode(door.code)!) : null,
    p_event_id: door.eventId ?? null,
    p_user_id: door.eventId ? userId : null,
  }).maybeSingle();
  if (error) throw error;
  if (event) return { event: event as OpenRideEvent, userId };
  return (door.code ? await limitKey("ride-code", clientAddress(request), WRONG_CODES) : null) ?? jsonError(CLOSED, 404);
}
