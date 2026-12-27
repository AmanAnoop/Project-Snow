import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { chooseRideMatch, fallbackDriveMinutes, prepareRideMatch, type RidePoint, type WaitingRide } from "@/lib/rides/match";
import { loadRideDurations } from "@/lib/rides/matrix";
import { sendRideTexts } from "@/lib/rides/texts";
import { readRideSettings } from "@/lib/rides/settings";

interface Night {
  pickup: RidePoint;
  last_call_at: string | null;
  ends_at: string;
  settings: unknown;
  waiting: Array<{ id: string; lat: number | null; lng: number | null; group_size: number; requested_at: string; times_passed: number; front: boolean }>;
  cars: Array<{ driver_id: string; seats: number; back_at: string | null }>;
}
interface Options { now?: () => number; durations?: typeof loadRideDurations }

const MINUTE = 60_000;
/** Enough for a big night's cars, and an end to it when others keep getting there first. */
const MOST_TRIES = 24;

async function call<T>(service: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T | null> {
  const { data, error } = await service.rpc(fn, args);
  if (error) throw error;
  return data as T | null;
}

/**
 * Gives every free car its riders. The matcher picks, and the database decides:
 * a seat is only taken in ride_reserve_run. Never throws. Whoever asked keeps
 * their place, and the next open page tries again.
 */
export async function dispatchRides(service: SupabaseClient, eventId: string, options: Options = {}): Promise<void> {
  await fillCars(service, eventId, options);
  // However that ended: whoever got a car just now, and whoever still has to hear about theirs.
  await sendRideTexts(service, eventId);
}

async function fillCars(service: SupabaseClient, eventId: string, { now = Date.now, durations = loadRideDurations }: Options): Promise<void> {
  try {
    await ensurePlatformSecretsLoaded();
    for (let tries = 0; tries < MOST_TRIES; tries += 1) {
      const night = await call<Night>(service, "ride_dispatch_input", { p_event_id: eventId });
      if (!night?.waiting.length || !night.cars.length) return;
      const settings = readRideSettings(night.settings);
      const { pickup } = night;
      const nowMs = now();
      const waiting: WaitingRide[] = night.waiting.map((r) => ({
        // A typed address without a point counts as near the pickup, so it is never left behind.
        id: r.id, destination: r.lat === null || r.lng === null ? pickup : { lat: r.lat, lng: r.lng },
        groupSize: r.group_size, requestedAtMs: Date.parse(r.requested_at), timesPassed: r.times_passed, priority: r.front,
      }));
      const lastCallAtMs = Date.parse(night.last_call_at ?? night.ends_at) - (night.last_call_at ? 0 : 30 * MINUTE);

      let lookAgain = Infinity;
      let changed = false;
      for (const car of night.cars) {
        const backMs = car.back_at ? Date.parse(car.back_at) : 0;
        const next = prepareRideMatch({ pickup, waiting, seats: car.seats, nowMs, carArrivalAtMs: backMs, lastCallAtMs, settings });
        if (next.kind === "wait") lookAgain = Math.min(lookAgain, next.retryAtMs);
        if (next.kind !== "ready") continue;
        const { candidates } = next.pool;
        const match = chooseRideMatch(next.pool, await durations([pickup, ...candidates.map((r) => r.destination)]));
        const run = await call<string>(service, "ride_reserve_run", { p_event_id: eventId, p_driver_id: car.driver_id, p_requests: match.requestIdsInDropOrder, p_passed: match.passedRequestIds });
        if (run) {
          const last = candidates.find((r) => r.id === match.requestIdsInDropOrder.at(-1))!.destination;
          const minutes = match.driveMinutes + fallbackDriveMinutes(last, pickup, settings);
          await call(service, "ride_set_back", { p_driver_id: car.driver_id, p_back_at: new Date(Math.max(nowMs, backMs) + minutes * MINUTE).toISOString() });
        }
        // The line is different now, whoever got there first.
        changed = true;
        break;
      }
      if (changed) continue;
      if (Number.isFinite(lookAgain)) await call(service, "ride_set_match_after", { p_event_id: eventId, p_at: new Date(lookAgain).toISOString() });
      return;
    }
  } catch (err) {
    console.error("[rides] dispatch", (err as { message?: string })?.message);
  }
}

/** Open pages call this as they refresh, so a car waiting for a second rider leaves on time without a clock. */
export async function matchIfDue(service: SupabaseClient, eventId: string): Promise<void> {
  try {
    if (await call<boolean>(service, "ride_claim_match", { p_event_id: eventId })) await dispatchRides(service, eventId);
  } catch (err) {
    console.error("[rides] match", (err as { message?: string })?.message);
  }
}
