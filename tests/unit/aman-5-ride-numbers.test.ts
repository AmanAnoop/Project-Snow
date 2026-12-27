import { describe, expect, it } from "vitest";
import { straightLineMiles } from "@/lib/rides/match";
import { PIN_MAP, pointAt } from "@/lib/rides/pin";
import { DEFAULT_RIDE_SETTINGS, readRideSettings } from "@/lib/rides/settings";
import { estimateWaitMinutes } from "@/lib/rides/wait";

describe("a rider's wait", () => {
  const wait = (ridersAhead: number, cars: Array<[number, number]>, groupSize = 1) => estimateWaitMinutes({ ridersAhead, groupSize, tripMinutes: 25, cars: cars.map(([seats, backInMinutes]) => ({ seats, backInMinutes })) });
  it("is short when a car is there, and grows by a trip for each full car ahead", () => {
    expect(wait(0, [[4, 0]])).toBe(5);
    expect(wait(3, [[4, 0]])).toBe(5);
    expect(wait(4, [[4, 0]])).toBe(25);
    expect(wait(8, [[4, 0]])).toBe(50);
    expect(wait(8, [[4, 0], [4, 10]])).toBe(25);
    expect(wait(0, [[4, 12]])).toBe(15);
  });
  it("isn't guessed when no car is driving or none fits the group", () => {
    expect(wait(0, [])).toBeNull();
    expect(wait(0, [[4, 0]], 5)).toBeNull();
  });
});

describe("the chapter's numbers", () => {
  it("are used when they make sense, and the usual ones otherwise", () => {
    expect(readRideSettings({ maxDestinationMinutes: 30, noShowMinutes: 0, poolSize: "9", maxPasses: Number.NaN, other: 1 })).toEqual({ ...DEFAULT_RIDE_SETTINGS, maxDestinationMinutes: 30 });
    for (const nothing of [null, undefined, "x", []]) expect(readRideSettings(nothing)).toEqual(DEFAULT_RIDE_SETTINGS);
  });
});

describe("the pin", () => {
  const center = { lat: 30.6, lng: -96.3 };
  it("stays where it is for a tap in the middle", () => {
    const same = pointAt(center, PIN_MAP.width / 2, PIN_MAP.height / 2);
    expect(same.lat).toBeCloseTo(center.lat, 9);
    expect(same.lng).toBeCloseTo(center.lng, 9);
  });
  it("moves the way and the distance of the tap", () => {
    const northEast = pointAt(center, PIN_MAP.width / 2 + 100, PIN_MAP.height / 2 - 100);
    expect(northEast.lat).toBeGreaterThan(center.lat);
    expect(northEast.lng).toBeGreaterThan(center.lng);
    // 100 px at zoom 15 and this latitude is about 206 meters each way.
    expect(straightLineMiles(center, { lat: northEast.lat, lng: center.lng }) * 1609.34).toBeCloseTo(206, -1);
    expect(straightLineMiles(center, { lat: center.lat, lng: northEast.lng }) * 1609.34).toBeCloseTo(206, -1);
  });
});
