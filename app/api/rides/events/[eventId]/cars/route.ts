import { orgRoute } from "@/lib/api/org-route";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { eventRoute } from "@/lib/rides/officer";
import { rideMapPicture } from "@/lib/rides/picture";

/** One picture with every car on a drive, for an officer. Nothing when there is no map or no car to show. */
export const POST = orgRoute(eventRoute, async ({ supabase, params: { eventId } }) => {
  const { data, error } = await supabase.rpc("ride_car_places", { p_event_id: eventId });
  if (error) throw error;
  const cars = ((data ?? []) as Array<{ lat: number; lng: number }>).slice(0, 26);
  if (!cars.length) return new Response(null, { status: 204 });
  await ensurePlatformSecretsLoaded();
  const pins = cars.map(({ lat, lng }, i) => ({ lat, lng, letter: String.fromCharCode(97 + i) }));
  const picture = await rideMapPicture(pins.length === 1 ? { center: pins[0], pins, zoom: 13 } : { pins });
  return picture ? new Response(picture, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } }) : new Response(null, { status: 204 });
});
