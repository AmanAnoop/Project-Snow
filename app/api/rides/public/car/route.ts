import { z } from "zod";
import { publicRoute } from "@/lib/api/org-route";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { rideToken } from "@/lib/rides/open";
import { rideMapPicture } from "@/lib/rides/picture";
import type { CarPlace } from "@/lib/rides/rider-view";
import { hashRideSecret } from "@/lib/rides/tokens";
import { createServiceClient } from "@/lib/supabase/server";

/** A picture of this rider's own car, and the pickup point while it is on its way. Nothing when there is no map or no place: the words are enough. */
export const POST = publicRoute(
  { name: "ride-car", limit: { limit: 300, windowMs: 60_000 }, body: z.object({ ride: rideToken }) },
  async ({ body }) => {
    const service = await createServiceClient();
    const { data, error } = await service.rpc("ride_car_place", { p_ride_hash: hashRideSecret(body.ride) });
    if (error) throw error;
    const car = data as CarPlace | null;
    if (!car) return new Response(null, { status: 204 });
    await ensurePlatformSecretsLoaded();
    const here = { lat: car.lat, lng: car.lng, letter: "c" };
    const picture = await rideMapPicture(car.coming ? { pins: [here, { lat: car.pickup_lat, lng: car.pickup_lng }] } : { center: here, pins: [here] });
    return picture ? new Response(picture, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } }) : new Response(null, { status: 204 });
  },
);
