import { z } from "zod";
import { publicRoute } from "@/lib/api/org-route";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { oneDoor, openRideEvent, rideDoor } from "@/lib/rides/open";
import { rideMapPicture } from "@/lib/rides/picture";

/** The picture behind the pin picker. Answers with nothing when there is no map, and the page goes on without it. */
export const POST = publicRoute(
  { name: "ride-map", limit: { limit: 120, windowMs: 60_000 }, body: z.object({ ...rideDoor, lat: z.number().min(-85).max(85), lng: z.number().min(-180).max(180) }).refine(oneDoor) },
  async ({ request, body }) => {
    const opened = await openRideEvent(request, body);
    if (opened instanceof Response) return opened;
    await ensurePlatformSecretsLoaded();
    const picture = await rideMapPicture({ center: body, pins: [body] });
    return picture ? new Response(picture, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } }) : new Response(null, { status: 204 });
  },
);
