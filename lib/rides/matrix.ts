import "server-only";

import { getMapboxToken } from "@/lib/mapbox";
import type { RideDurations, RidePoint } from "./match";

/** Call once for a pickup and its prepared pool. Empty or missing cells use the matcher fallback. */
export async function loadRideDurations(
  points: readonly RidePoint[],
  { token = getMapboxToken(), fetchMatrix = fetch }: {
    token?: string | null;
    fetchMatrix?: typeof fetch;
  } = {},
): Promise<RideDurations> {
  if (!token || points.length < 2 || points.length > 25) return [];
  const coordinates = points.map(({ lat, lng }) => `${lng},${lat}`).join(";");
  const url = new URL(`https://api.mapbox.com/directions-matrix/v1/mapbox/driving/${coordinates}`);
  url.searchParams.set("access_token", token);

  try {
    const response = await fetchMatrix(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
      redirect: "error",
    });
    if (!response.ok) return [];
    const body = await response.json();
    if (body?.code !== "Ok" || !Array.isArray(body.durations) || body.durations.length !== points.length) return [];
    return body.durations.map((row: unknown) => Array.from({ length: points.length }, (_, i) => {
      const value: unknown = Array.isArray(row) ? row[i] : null;
      return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value / 60 : null;
    }));
  } catch {
    return [];
  }
}
