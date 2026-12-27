import "server-only";

import { getMapboxToken } from "@/lib/mapbox";
import { straightLineMiles, type RidePoint } from "@/lib/rides/match";

export interface RidePlace {
  /** "200 Main St" */
  label: string;
  /** "Bryan, Texas 77801" */
  detail: string;
  address: string;
  lat: number;
  lng: number;
}

/** A ride home isn't a road trip. This keeps a street of the same name in another state off the list. */
const FARTHEST_MILES = 60;

/**
 * Street addresses near the pickup point. `ok` is false when the map couldn't
 * answer: the page then takes the address as it was typed. Never throws, and
 * never logs what someone typed.
 */
export async function searchRideAddresses(
  typed: string, near: RidePoint | null, { token = getMapboxToken(), fetchMap = fetch }: { token?: string | null; fetchMap?: typeof fetch } = {},
): Promise<{ ok: boolean; places: RidePlace[] }> {
  const q = typed.trim();
  if (q.length < 3) return { ok: true, places: [] };
  if (!token) return { ok: false, places: [] };
  const url = new URL(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(q)}.json`);
  url.searchParams.set("access_token", token);
  url.searchParams.set("autocomplete", "true");
  url.searchParams.set("country", "us");
  url.searchParams.set("limit", "5");
  if (near) url.searchParams.set("proximity", `${near.lng},${near.lat}`);
  url.searchParams.set("types", "address,poi");
  try {
    const response = await fetchMap(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(3000) });
    const body = response.ok ? await response.json() : null;
    if (!Array.isArray(body?.features)) return { ok: false, places: [] };
    const places = (body.features as Array<{ place_name?: unknown; center?: unknown }>).flatMap(({ place_name, center }) => {
      const [lng, lat] = Array.isArray(center) ? (center as unknown[]) : [];
      if (typeof place_name !== "string" || typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
      if (near && straightLineMiles(near, { lat, lng }) > FARTHEST_MILES) return [];
      const address = place_name.replace(/, United States$/, "").slice(0, 300);
      const [label, ...rest] = address.split(", ");
      return [{ label, detail: rest.join(", "), address, lat, lng }];
    });
    return { ok: true, places };
  } catch {
    return { ok: false, places: [] };
  }
}
