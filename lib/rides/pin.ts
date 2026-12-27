import type { RidePoint } from "@/lib/rides/match";

/** The pin picker's picture: its size, and how close it looks. */
export const PIN_MAP = { width: 320, height: 220, zoom: 15 };

/** Where a tap on the picture is, for a picture centered on `center`. Mapbox pictures are 512 px to the world at zoom 0. */
export function pointAt(center: RidePoint, x: number, y: number, map = PIN_MAP): RidePoint {
  const world = 512 * 2 ** map.zoom;
  const lng = center.lng + ((x - map.width / 2) / world) * 360;
  const mercator = Math.log(Math.tan(Math.PI / 4 + (center.lat * Math.PI) / 360)) - ((y - map.height / 2) / world) * 2 * Math.PI;
  const lat = (Math.atan(Math.exp(mercator)) * 360) / Math.PI - 90;
  return { lat, lng };
}
