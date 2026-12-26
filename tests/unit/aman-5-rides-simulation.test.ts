import { expect, it } from "vitest";
import {
  chooseRideMatch, DEFAULT_RIDE_MATCH_SETTINGS as settings, fallbackDriveMinutes, prepareRideMatch,
  type RideMatch, type WaitingRide,
} from "@/lib/rides/match";

const minute = 60_000;
const pickup = { lat: 40, lng: -86 };

function fakeNight(seed: number): WaitingRide[] {
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  // Six dispersed neighborhoods, with a different mix and door locations each night.
  return Array.from({ length: 40 }, (_, i) => {
    const direction = Math.floor(random() * 6) * Math.PI / 3 + (random() - 0.5) * 0.3;
    const radius = 0.015 + random() * 0.036;
    return {
      id: String(i),
      destination: {
        lat: pickup.lat + Math.sin(direction) * radius,
        lng: pickup.lng + Math.cos(direction) * radius / Math.cos(pickup.lat * Math.PI / 180),
      },
      groupSize: 1,
      requestedAtMs: 0,
      timesPassed: 0,
    };
  });
}

function simulateNight(seed: number, cars: number, lastCall: boolean) {
  let waiting = fakeNight(seed);
  const availableAt = Array<number>(cars).fill(0);
  let waitTotal = 0;
  let lastHome = 0;
  while (waiting.length) {
    const car = availableAt.indexOf(Math.min(...availableAt));
    const carArrivalAtMs = availableAt[car];
    let nowMs = carArrivalAtMs;
    let match: RideMatch;
    for (;;) {
      const next = prepareRideMatch({
        pickup, waiting, seats: 4, nowMs, carArrivalAtMs,
        settings, lastCallAtMs: lastCall ? 0 : undefined,
      });
      if (next.kind === "wait") {
        nowMs = next.retryAtMs;
        continue;
      }
      if (next.kind === "idle") throw new Error("A synthetic request did not fit");
      match = chooseRideMatch(next.pool);
      break;
    }
    const lastStop = waiting.find((ride) => ride.id === match.requestIdsInDropOrder.at(-1))!;
    const boardingAndStops = 2 + match.requestIdsInDropOrder.length;
    const homeAt = nowMs / minute + match.driveMinutes + boardingAndStops;
    lastHome = Math.max(lastHome, homeAt);
    waitTotal += nowMs / minute * match.riders;
    availableAt[car] = (homeAt + fallbackDriveMinutes(lastStop.destination, pickup, settings)) * minute;

    const served = new Set(match.requestIdsInDropOrder);
    const passed = new Set(match.passedRequestIds);
    waiting = waiting.filter((ride) => !served.has(ride.id)).map((ride) => ({
      ...ride, timesPassed: ride.timesPassed + Number(passed.has(ride.id)),
    }));
    expect(match.riders).toBeGreaterThan(0);
    expect(match.riders).toBeLessThanOrEqual(4);
    expect(waiting.every((ride) => ride.timesPassed <= settings.maxPasses)).toBe(true);
  }
  return { wait: waitTotal / 40, lastHome };
}

function simulate(cars: number, lastCall: boolean) {
  const nights = Array.from({ length: 60 }, (_, i) => simulateNight(i + 1, cars, lastCall));
  return {
    wait: nights.reduce((sum, night) => sum + night.wait, 0) / nights.length,
    lastHome: nights.reduce((sum, night) => sum + night.lastHome, 0) / nights.length,
  };
}

it("compares dispatch and last-home times with the planning benchmark using seeded fake nights", () => {
  const baseline = simulate(3, false);
  const routingOnly = simulate(3, true);
  const moreCars = simulate(5, true);
  console.info("Synthetic wait and last-home minutes", { baseline, routingOnly, moreCars });
  expect(moreCars.wait).toBeLessThan(baseline.wait);
  expect(moreCars.lastHome).toBeLessThan(baseline.lastHome);
  expect(baseline.wait - moreCars.wait).toBeGreaterThan(Math.abs(baseline.wait - routingOnly.wait));
});
