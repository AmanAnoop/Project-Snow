export interface RidePoint {
  lat: number;
  lng: number;
}

export interface WaitingRide {
  id: string;
  destination: RidePoint;
  groupSize: number;
  requestedAtMs: number;
  timesPassed: number;
  priority?: boolean;
}

export const DEFAULT_RIDE_MATCH_SETTINGS = {
  maxPasses: 3,
  poolSize: 10,
  maxExtraMinutesPerRequest: 8,
  dispatchLeadMinutes: 3,
  soloWaitMinutes: 3,
  lastCallTieMinutes: 5,
  maxDestinationMinutes: 15,
  fallbackRoadFactor: 1.3,
  fallbackSpeedMph: 20,
};

export type RideMatchSettings = typeof DEFAULT_RIDE_MATCH_SETTINGS;
export type RideDurations = ReadonlyArray<ReadonlyArray<number | null>>;

const minuteMs = 60_000;
// Bound the subset search even when a chapter increases its pool size.
const maxPoolSize = 14;

export function straightLineMiles(from: RidePoint, to: RidePoint): number {
  const radians = Math.PI / 180;
  const latHalf = (to.lat - from.lat) * radians / 2;
  const lngHalf = (to.lng - from.lng) * radians / 2;
  const a = Math.sin(latHalf) ** 2
    + Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin(lngHalf) ** 2;
  return 2 * 3958.76 * Math.asin(Math.sqrt(Math.min(1, a)));
}

export function fallbackDriveMinutes(from: RidePoint, to: RidePoint, settings: RideMatchSettings): number {
  return straightLineMiles(from, to) * settings.fallbackRoadFactor * 60 / settings.fallbackSpeedMph;
}

export function driveMinutes(
  from: RidePoint, to: RidePoint, estimate: number | null | undefined, settings: RideMatchSettings,
): number {
  return estimate != null && Number.isFinite(estimate) && estimate >= 0
    ? estimate
    : fallbackDriveMinutes(from, to, settings);
}

export function isWithinRideRange(
  pickup: RidePoint, destination: RidePoint, estimate: number | null, settings: RideMatchSettings,
): boolean {
  return driveMinutes(pickup, destination, estimate, settings) <= settings.maxDestinationMinutes;
}

export interface RideMatchInput {
  pickup: RidePoint;
  waiting: readonly WaitingRide[];
  seats: number;
  nowMs: number;
  carArrivalAtMs: number;
  lastCallAtMs?: number;
  settings: RideMatchSettings;
}

export interface RideMatchPool {
  pickup: RidePoint;
  candidates: WaitingRide[];
  lastCallIds: ReadonlySet<string>;
  /** Pass counts can only change on a successful seat reservation. */
  waitingInOrder: WaitingRide[];
  seats: number;
  nowMs: number;
  settings: RideMatchSettings;
}

export type RideMatchPreparation =
  | { kind: "idle" }
  | { kind: "wait"; retryAtMs: number }
  | { kind: "ready"; pool: RideMatchPool };

export function prepareRideMatch(input: RideMatchInput): RideMatchPreparation {
  const { pickup, waiting, seats, nowMs, carArrivalAtMs, lastCallAtMs, settings } = input;
  const fitting = waiting.filter((ride) =>
    Number.isInteger(ride.groupSize) && ride.groupSize > 0 && ride.groupSize <= seats,
  );
  if (!fitting.length) return { kind: "idle" };

  const matchAtMs = carArrivalAtMs - settings.dispatchLeadMinutes * minuteMs;
  if (nowMs < matchAtMs) return { kind: "wait", retryAtMs: matchAtMs };

  if (fitting.length === 1 && fitting[0].groupSize < seats) {
    const departAtMs = Math.max(carArrivalAtMs, fitting[0].requestedAtMs) + settings.soloWaitMinutes * minuteMs;
    if (nowMs < departAtMs) return { kind: "wait", retryAtMs: departAtMs };
  }

  const lastCallIds = new Set(fitting.filter((ride) =>
    lastCallAtMs !== undefined && nowMs >= lastCallAtMs
    && ride.requestedAtMs >= lastCallAtMs
    && ride.requestedAtMs < lastCallAtMs + settings.lastCallTieMinutes * minuteMs,
  ).map((ride) => ride.id));

  const rank = (ride: WaitingRide) => {
    if (ride.timesPassed >= settings.maxPasses) return 0;
    return ride.priority ? 1 : 2;
  };
  const joinedAt = (ride: WaitingRide) => lastCallIds.has(ride.id) ? lastCallAtMs! : ride.requestedAtMs;
  const waitingInOrder = fitting.sort((a, b) => {
    const order = rank(a) - rank(b) || joinedAt(a) - joinedAt(b);
    if (order || rank(a) !== 2 || !lastCallIds.has(a.id) || !lastCallIds.has(b.id)) {
      return order || a.requestedAtMs - b.requestedAtMs;
    }
    return straightLineMiles(pickup, b.destination) - straightLineMiles(pickup, a.destination);
  });

  // Select the farthest request first in last call, then consider its nearest tied neighbors.
  const anchor = waitingInOrder[0];
  const candidates = waitingInOrder.slice(1);
  if (rank(anchor) === 2 && lastCallIds.has(anchor.id)) {
    candidates.sort((a, b) => {
      const aTied = rank(a) === 2 && lastCallIds.has(a.id);
      const bTied = rank(b) === 2 && lastCallIds.has(b.id);
      if (aTied && bTied) {
        return straightLineMiles(anchor.destination, a.destination) - straightLineMiles(anchor.destination, b.destination);
      }
      return Number(bTied) - Number(aTied);
    });
  }

  return {
    kind: "ready",
    pool: {
      pickup, seats, nowMs, settings, waitingInOrder, lastCallIds,
      candidates: [anchor, ...candidates].slice(0, Math.max(1, Math.min(maxPoolSize, settings.poolSize))),
    },
  };
}

export interface RideMatch {
  requestIdsInDropOrder: string[];
  passedRequestIds: string[];
  riders: number;
  driveMinutes: number;
}

/** Matrix order is pickup, then each candidate. Matrix cells are driving minutes. */
export function chooseRideMatch(pool: RideMatchPool, durations: RideDurations = []): RideMatch {
  const { pickup, candidates, seats, nowMs, settings, waitingInOrder, lastCallIds } = pool;
  const points = [pickup, ...candidates.map((ride) => ride.destination)];
  const minutes = points.map((from, i) => points.map((to, j) => driveMinutes(from, to, durations[i]?.[j], settings)));
  const pickFromLastCall = lastCallIds.has(candidates[0].id)
    && !candidates[0].priority && candidates[0].timesPassed < settings.maxPasses;
  const neighbors = candidates.map((_, i) => i).slice(1)
    .filter((i) => pickFromLastCall && lastCallIds.has(candidates[i].id))
    .sort((a, b) => minutes[1][a + 1] - minutes[1][b + 1]);
  // Protected requests are a prefix of both the queue and the pool.
  const protectedCount = candidates.filter((ride) => ride.timesPassed >= settings.maxPasses).length;

  const subsetCount = 1 << candidates.length;
  const costs = Array.from({ length: subsetCount }, () => new Float64Array(candidates.length).fill(Infinity));
  const previous = Array.from({ length: subsetCount }, () => new Int8Array(candidates.length).fill(-1));

  let bestMask = 1;
  let bestEnd = 0;
  let bestSeats = candidates[0].groupSize;
  let bestMinutes = minutes[0][1];
  let bestWait = Math.max(0, nowMs - candidates[0].requestedAtMs);
  // Two directions may differ. Retain each subset's shortest path to every possible final stop.
  for (let mask = 1; mask < subsetCount; mask++) {
    const stops = candidates.flatMap((_, i) => mask & (1 << i) ? [i] : []);
    const riders = stops.reduce((sum, i) => sum + candidates[i].groupSize, 0);
    if (riders > seats) continue;

    for (const end of stops) {
      if (stops.length === 1) {
        costs[mask][end] = minutes[0][end + 1];
        continue;
      }
      const prefix = mask ^ (1 << end);
      for (const before of stops) {
        if (before === end) continue;
        const time = costs[prefix][before] + minutes[before + 1][end + 1];
        if (time < costs[mask][end]) {
          costs[mask][end] = time;
          previous[mask][end] = before;
        }
      }
    }

    // Bit 0 is the first fitting request and stays on every offered run.
    if (!(mask & 1)) continue;
    let seatsLeft = seats;
    let passesProtected = false;
    for (let i = 0; i < protectedCount && i < stops[stops.length - 1]; i++) {
      if (mask & (1 << i)) {
        seatsLeft -= candidates[i].groupSize;
      } else if (candidates[i].groupSize <= seatsLeft) {
        passesProtected = true;
        break;
      }
    }
    if (passesProtected) continue;
    const end = stops.reduce((fastest, i) => costs[mask][i] < costs[mask][fastest] ? i : fastest);
    const time = costs[mask][end];
    if (time > minutes[0][1] + settings.maxExtraMinutesPerRequest * (stops.length - 1)) continue;

    const wait = stops.reduce((sum, i) => sum + Math.max(0, nowMs - candidates[i].requestedAtMs), 0);
    const nearestChanged = neighbors.find((i) => (mask ^ bestMask) & (1 << i));
    const efficiency = time / riders - bestMinutes / bestSeats;
    const better = nearestChanged !== undefined
      ? Boolean(mask & (1 << nearestChanged))
      : efficiency < 0 || (efficiency === 0 && wait > bestWait);
    if (better) {
      bestMask = mask;
      bestEnd = end;
      bestSeats = riders;
      bestMinutes = time;
      bestWait = wait;
    }
  }

  const requestIdsInDropOrder: string[] = [];
  for (let mask = bestMask, end = bestEnd; end !== -1;) {
    requestIdsInDropOrder.push(candidates[end].id);
    const before = previous[mask][end];
    mask ^= 1 << end;
    end = before;
  }
  requestIdsInDropOrder.reverse();

  const selected = new Set(requestIdsInDropOrder);
  const lastSelected = waitingInOrder.findLastIndex((ride) => selected.has(ride.id));
  const passedRequestIds = waitingInOrder.slice(0, lastSelected)
    .filter((ride) => !selected.has(ride.id) && ride.timesPassed < settings.maxPasses)
    .map((ride) => ride.id);

  return { requestIdsInDropOrder, passedRequestIds, riders: bestSeats, driveMinutes: bestMinutes };
}
