import "server-only";

import { getMapboxToken } from "@/lib/mapbox";
import type { RidePoint } from "@/lib/rides/match";
import { PIN_MAP } from "@/lib/rides/pin";

/** A plain map picture, fetched by the server so a page needs no map library. Null when the map can't: the page then goes without. */
export async function rideMapPicture(
  { center, pins, zoom = PIN_MAP.zoom }: { center?: RidePoint; pins: Array<RidePoint & { letter?: string }>; zoom?: number },
  { token = getMapboxToken(), fetchMap = fetch }: { token?: string | null; fetchMap?: typeof fetch } = {},
): Promise<ArrayBuffer | null> {
  if (!token) return null;
  const at = (n: number) => n.toFixed(5);
  const overlay = pins.map((p) => `pin-s${p.letter ? `-${p.letter}` : ""}+f6f3ea(${at(p.lng)},${at(p.lat)})`).join(",");
  const view = center ? `${at(center.lng)},${at(center.lat)},${zoom},0` : "auto";
  const url = new URL(`https://api.mapbox.com/styles/v1/mapbox/dark-v11/static/${overlay ? `${overlay}/` : ""}${view}/${PIN_MAP.width}x${PIN_MAP.height}@2x`);
  if (!center) url.searchParams.set("padding", "40");
  url.searchParams.set("access_token", token);
  try {
    const response = await fetchMap(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3000) });
    return response.ok && (response.headers.get("content-type") ?? "").startsWith("image/") ? await response.arrayBuffer() : null;
  } catch {
    return null;
  }
}
