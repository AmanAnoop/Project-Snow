import { NextResponse } from "next/server";
import { z } from "zod";
import { publicRoute } from "@/lib/api/org-route";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { oneDoor, openRideEvent, rideDoor } from "@/lib/rides/open";
import { searchRideAddresses } from "@/lib/rides/places";

/**
 * Street addresses for someone asking for a ride. Only with a way into an open
 * event. What they type goes in the body, so it stays out of request logs. A
 * whole party can share one address on the internet, so the limit is roomy.
 */
export const POST = publicRoute(
  { name: "ride-places", limit: { limit: 1500, windowMs: 60_000 }, body: z.object({ ...rideDoor, q: z.string().max(200) }).refine(oneDoor) },
  async ({ request, body }) => {
    const opened = await openRideEvent(request, body);
    if (opened instanceof Response) return opened;
    await ensurePlatformSecretsLoaded();
    const { ok, places } = await searchRideAddresses(body.q, { lat: opened.event.pickup_lat, lng: opened.event.pickup_lng });
    return NextResponse.json(ok ? { places } : { places, mapDown: true }, { headers: { "Cache-Control": "no-store" } });
  },
);
