import { describe, expect, it, vi } from "vitest";
import {
  chooseRideMatch, DEFAULT_RIDE_MATCH_SETTINGS, driveMinutes, fallbackDriveMinutes,
  isWithinRideRange, prepareRideMatch,
  type RideMatchInput, type RideDurations, type WaitingRide,
} from "@/lib/rides/match";
import { loadRideDurations } from "@/lib/rides/matrix";

const settings = DEFAULT_RIDE_MATCH_SETTINGS;
const pickup = { lat: 40, lng: -86 };
const minute = 60_000;
const nowMs = 10 * minute;

function ride(id: string, fields: Partial<WaitingRide> = {}): WaitingRide {
  return { id, destination: pickup, groupSize: 1, requestedAtMs: 0, timesPassed: 0, ...fields };
}

function input(waiting: WaitingRide[], options: Partial<RideMatchInput> = {}): RideMatchInput {
  return { pickup, seats: 3, waiting, nowMs, carArrivalAtMs: nowMs, settings, ...options };
}

function pool(waiting: WaitingRide[], options?: Partial<RideMatchInput>) {
  const preparation = prepareRideMatch(input(waiting, options));
  if (preparation.kind !== "ready") throw new Error("Expected a ready car");
  return preparation.pool;
}

describe("Safe Rides matching", () => {
  it("chooses the front fitting group and never splits a group to fill a spare seat", () => {
    const waiting = [ride("too large", { groupSize: 4 }), ride("first", { groupSize: 2 }), ride("pair", { groupSize: 2 }), ride("single")];
    const match = chooseRideMatch(pool(waiting), [
      [0, 8, 8, 8],
      [8, 0, 8, 1],
      [8, 8, 0, 8],
      [8, 1, 8, 0],
    ]);
    expect(match).toEqual({
      requestIdsInDropOrder: ["single", "first"], passedRequestIds: ["pair"], riders: 3, driveMinutes: 9,
    });
  });

  it("chooses protected groups in waiting order even under repeated pressure for closer groups", () => {
    const old = ride("old");
    const passUps = [];
    for (let run = 0; run <= settings.maxPasses; run++) {
      const first = ride("first", { requestedAtMs: -minute });
      const nearby = ride("nearby", { requestedAtMs: minute });
      const prepared = pool([first, old, nearby], { seats: 2 });
      const points = prepared.candidates.map((rider) => rider.id);
      const matrix = ["pickup", ...points].map((from) => ["pickup", ...points].map((to) =>
        from === to ? 0 : from === "old" || to === "old" ? 20 : to === "pickup" || from === "pickup" ? 6 : 1,
      ));
      const match = chooseRideMatch(prepared, matrix);
      if (match.passedRequestIds.includes(old.id)) old.timesPassed++;
      passUps.push(match.passedRequestIds);
      expect(match.requestIdsInDropOrder).toContain(run === settings.maxPasses ? old.id : nearby.id);
    }
    expect(passUps).toEqual([["old"], ["old"], ["old"], []]);
  });

  it("keeps the ten-request pool and honors officer priority", () => {
    const waiting = Array.from({ length: 12 }, (_, i) => ride(String(i), { requestedAtMs: i }));
    expect(pool(waiting).candidates.map(({ id }) => id)).toEqual(waiting.slice(0, 10).map(({ id }) => id));
    waiting[11].priority = true;
    expect(pool(waiting).candidates[0].id).toBe("11");
  });

  it("reserves spare seats for a second protected request ahead of a quicker newer one", () => {
    const waiting = [
      ride("first protected", { timesPassed: 3 }),
      ride("second protected", { timesPassed: 3 }),
      ride("new rider"),
    ];
    const matrix = [[0, 10, 12, 10], [10, 0, 5, 1], [12, 5, 0, 5], [10, 1, 5, 0]];
    const match = chooseRideMatch(pool(waiting, { seats: 2 }), matrix);
    expect(match.requestIdsInDropOrder).toEqual(["first protected", "second protected"]);

    waiting[1].groupSize = 2;
    expect(chooseRideMatch(pool(waiting, { seats: 2 }), matrix).requestIdsInDropOrder)
      .toEqual(["new rider", "first protected"]);
  });

  it("tries asymmetric drop orders, using a short prefix even if it serves the first request last", () => {
    const match = chooseRideMatch(pool([ride("first"), ride("second"), ride("third")]), [
      [0, 10, 7, 6],
      [10, 0, 10, 12],
      [7, 1, 0, 20],
      [6, 9, 1, 0],
    ]);
    expect(match.requestIdsInDropOrder).toEqual(["third", "second", "first"]);
    expect(match.driveMinutes).toBe(8);
  });

  it("rejects too much added driving and breaks efficiency ties by total wait", () => {
    const waiting = [ride("first"), ride("older", { requestedAtMs: 1 }), ride("newer", { requestedAtMs: 2 })];
    const tooFar: RideDurations = [[0, 20, 29], [20, 0, 9], [29, 9, 0]];
    expect(chooseRideMatch(pool(waiting.slice(0, 2)), tooFar).requestIdsInDropOrder).toEqual(["first"]);
    const tied: RideDurations = [[0, 10, 10, 10], [10, 0, 2, 2], [10, 2, 0, 2], [10, 2, 2, 0]];
    expect(chooseRideMatch(pool(waiting, { seats: 2 }), tied).requestIdsInDropOrder).toEqual(["older", "first"]);
  });

  it("matches when the car is about three minutes away and releases a lone request after the car can leave", () => {
    const waiting = [ride("first"), ride("second")];
    expect(prepareRideMatch(input(waiting, { carArrivalAtMs: nowMs + 4 * minute })))
      .toEqual({ kind: "wait", retryAtMs: nowMs + minute });
    expect(prepareRideMatch(input(waiting, { carArrivalAtMs: nowMs + 3 * minute })).kind).toBe("ready");
    expect(prepareRideMatch(input(waiting.slice(0, 1))))
      .toEqual({ kind: "wait", retryAtMs: nowMs + 3 * minute });
    expect(prepareRideMatch(input(waiting.slice(0, 1), { carArrivalAtMs: nowMs - 3 * minute })).kind).toBe("ready");
    expect(prepareRideMatch(input([waiting[0], ride("too large", { groupSize: 4 })])))
      .toEqual({ kind: "wait", retryAtMs: nowMs + 3 * minute });
  });

  it("starts last call with the farthest tied request and fills with its nearest tied neighbor", () => {
    const waiting = [
      ride("near pickup", { destination: { ...pickup, lat: 40.01 }, requestedAtMs: minute }),
      ride("farthest", { destination: { ...pickup, lat: 40.06 }, requestedAtMs: 2 * minute }),
      ride("near farthest", { destination: { ...pickup, lat: 40.05 }, requestedAtMs: 3 * minute }),
      ride("after cohort", { destination: { ...pickup, lat: 40.059 }, requestedAtMs: 6 * minute }),
    ];
    const prepared = pool(waiting, { seats: 2, lastCallAtMs: minute });
    expect(prepared.candidates.map(({ id }) => id)).toEqual(["farthest", "near farthest", "near pickup", "after cohort"]);
    expect(chooseRideMatch(prepared).requestIdsInDropOrder).toEqual(["near farthest", "farthest"]);
  });

  it("falls back to distance, road factor and speed and applies the configurable distance limit", () => {
    const destination = { ...pickup, lat: 40.05 };
    expect(fallbackDriveMinutes(pickup, destination, settings)).toBeCloseTo(13.47);
    expect(driveMinutes(pickup, destination, null, settings)).toBeCloseTo(13.47);
    expect(isWithinRideRange(pickup, destination, null, settings)).toBe(true);
    expect(isWithinRideRange(pickup, destination, null, { ...settings, maxDestinationMinutes: 10 })).toBe(false);
    expect(isWithinRideRange(pickup, destination, 16, settings)).toBe(false);
  });
});

describe("Safe Rides matrix", () => {
  it("puts all points in one request, converts seconds to minutes and keeps unreachable legs nullable", async () => {
    const destination = { lat: 40.1, lng: -86.2 };
    const fetchMatrix = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      code: "Ok", durations: [[0, 300], [null, 0]],
    }));
    await expect(loadRideDurations([pickup, destination], { token: "fake", fetchMatrix }))
      .resolves.toEqual([[0, 5], [null, 0]]);
    expect(fetchMatrix).toHaveBeenCalledOnce();
    expect(String(fetchMatrix.mock.calls[0][0])).toContain("/mapbox/driving/-86,40;-86.2,40.1");
  });

  it("allows dispatch with no token, a failed provider or an unusable matrix", async () => {
    const points = [pickup, { lat: 40.1, lng: -86.2 }];
    const fetchMatrix = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Response.json({ code: "Ok", durations: [] }));
    await expect(loadRideDurations(points, { token: null, fetchMatrix })).resolves.toEqual([]);
    expect(fetchMatrix).not.toHaveBeenCalled();
    await expect(loadRideDurations(points, { token: "fake", fetchMatrix })).resolves.toEqual([]);
    await expect(loadRideDurations(points, { token: "fake", fetchMatrix })).resolves.toEqual([]);
  });
});
