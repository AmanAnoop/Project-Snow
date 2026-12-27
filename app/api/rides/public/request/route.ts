import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import { clientAddress, limitKey } from "@/lib/rate-limit";
import { normalizePhone } from "@/lib/phone";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { dispatchRides } from "@/lib/rides/dispatch";
import { straightLineMiles } from "@/lib/rides/match";
import { loadRideDurations } from "@/lib/rides/matrix";
import { oneDoor, openRideEvent, rideDoor, rideToken } from "@/lib/rides/open";
import { readRideSettings } from "@/lib/rides/settings";
import { hashRideSecret } from "@/lib/rides/tokens";
import { createServiceClient } from "@/lib/supabase/server";

const body = z.object({
  ...rideDoor,
  /** Made by the phone. It opens this ride and no other, and finds the same ride when the first answer was lost. */
  ride: rideToken,
  name: z.string().trim().min(1).max(80),
  /** Empty only for someone else, who has no phone and whose helper's already has a ride. */
  phone: z.string().trim().max(40).default(""),
  forSomeoneElse: z.boolean().default(false),
  groupSize: z.number().int().min(1).max(12),
  address: z.string().trim().min(3).max(300),
  /** Missing when the map was down and the address was typed. */
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
}).refine(oneDoor).refine((b) => (b.lat === undefined) === (b.lng === undefined));

/** Asks for a ride home. No account, and nobody is refused for dues, standing, a block or a full guest list. */
export const POST = publicRoute(
  { name: "ride-request", limit: { limit: 300, windowMs: 60_000 }, body },
  async ({ request, body: ask }) => {
    const phone = normalizePhone(ask.phone);
    const noPhone = ask.forSomeoneElse && !ask.phone;
    if (!phone && !noPhone) return jsonError("Enter a phone number with its area code.", 400);
    const opened = await openRideEvent(request, ask);
    if (opened instanceof Response) return opened;
    const { event, userId } = opened;
    // One phone asking over and over, whatever network it is on.
    const limited = phone
      ? await limitKey("ride-phone", `${event.event_id}:${phone}`, { limit: 20, windowMs: 60 * 60_000 })
      : await limitKey("ride-no-phone", `${event.event_id}:${clientAddress(request)}`, { limit: 60, windowMs: 60 * 60_000 });
    if (limited) return limited;

    const service = await createServiceClient();
    if (ask.lat !== undefined && ask.lng !== undefined) {
      const night = await service.rpc("ride_dispatch_input", { p_event_id: event.event_id });
      if (night.error) throw night.error;
      const settings = readRideSettings((night.data as { settings?: unknown } | null)?.settings);
      const pickup = { lat: event.pickup_lat, lng: event.pickup_lng };
      const home = { lat: ask.lat, lng: ask.lng };
      await ensurePlatformSecretsLoaded();
      const [row] = await loadRideDurations([pickup, home]);
      // Without the map nobody is refused on a guess: only a place that is too far even in a straight line at 60 mph.
      const minutes = row?.[1] ?? straightLineMiles(pickup, home);
      if (minutes > settings.maxDestinationMinutes) {
        return jsonError(`That's about ${Math.round(minutes)} minutes away, and these cars go up to ${settings.maxDestinationMinutes}. The officer can help you find another way home.`, 422, { tooFar: true, officerPhone: event.officer_phone });
      }
    }

    const { error } = await service.rpc("ride_request", {
      p_event_id: event.event_id, p_link_id: event.link_id, p_user_id: ask.forSomeoneElse ? null : userId, p_token_hash: hashRideSecret(ask.ride), p_name: ask.name, p_phone: phone,
      p_for_someone_else: ask.forSomeoneElse, p_group_size: ask.groupSize, p_address: ask.address, p_lat: ask.lat ?? null, p_lng: ask.lng ?? null,
    });
    // This phone asked already, for other details. It is asked to keep or cancel that ride first.
    if (error?.code === "RD409") return jsonError(error.message, 409, { already: true });
    if (error) throw error;
    await dispatchRides(service, event.event_id);
    return NextResponse.json({ asked: true }, { status: 201 });
  },
);
