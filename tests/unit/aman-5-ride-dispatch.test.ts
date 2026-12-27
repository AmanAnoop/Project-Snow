import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/platform-secrets", () => ({ ensurePlatformSecretsLoaded: async () => {}, getPlatformSecretSync: () => undefined }));
import { dispatchRides, matchIfDue } from "@/lib/rides/dispatch";

// The database's side in small: one free car takes one run, and seats are checked there.
const NOW = Date.parse("2027-01-10T05:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
interface Waiting { id: string; lat: number | null; lng: number | null; group_size: number; requested_at: string; times_passed: number; front: boolean }
interface Car { driver_id: string; seats: number; back_at: string | null }
let waiting: Waiting[], cars: Car[], runs: Array<{ driver: string; riders: string[] }>, calls: Array<[string, Record<string, unknown>]>, lose: number, broken: string | null;
const rider = (id: string, minutes = 10, extra: Partial<Waiting> = {}): Waiting => ({ id, lat: 30.61, lng: -96.31, group_size: 1, requested_at: ago(minutes), times_passed: 0, front: false, ...extra });
const service: { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> } = {
  rpc: async (fn: string, args: Record<string, unknown>) => {
    calls.push([fn, args]);
    if (broken === fn) return { data: null, error: { message: "down" } };
    if (fn === "ride_dispatch_input") return { data: { pickup: { lat: 30.6, lng: -96.3 }, last_call_at: null, ends_at: ago(-240), settings: {}, waiting, cars }, error: null };
    if (fn === "ride_claim_match") return { data: true, error: null };
    if (fn === "ride_reserve_run") {
      if (lose-- > 0) return { data: null, error: null };
      const ids = args.p_requests as string[];
      waiting = waiting.filter((r) => !ids.includes(r.id));
      cars = cars.filter((c) => c.driver_id !== args.p_driver_id);
      runs.push({ driver: String(args.p_driver_id), riders: ids });
      return { data: "run", error: null };
    }
    return { data: null, error: null };
  },
};
const go = () => dispatchRides(service as never, "e1", { now: () => NOW, durations: async () => [] });
beforeEach(() => { waiting = []; cars = [{ driver_id: "d1", seats: 4, back_at: null }]; runs = []; calls = []; lose = 0; broken = null; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("sending cars", () => {
  it("fills every free car until the line or the cars run out", async () => {
    waiting = Array.from({ length: 6 }, (_, i) => rider(`r${i}`));
    cars.push({ driver_id: "d2", seats: 4, back_at: null });
    await go();
    expect(runs.map((r) => r.riders.length)).toEqual([4, 2]);
    expect(waiting).toEqual([]);
    expect(calls.filter(([fn]) => fn === "ride_set_back").map(([, a]) => a.p_driver_id)).toEqual(["d1", "d2"]);
  });
  it("waits a moment for a second rider, and says when to look again", async () => {
    waiting = [rider("r1", 0)];
    await go();
    expect(runs).toEqual([]);
    const again = calls.find(([fn]) => fn === "ride_set_match_after")![1].p_at as string;
    expect(Date.parse(again)).toBeGreaterThan(NOW);
    expect(Date.parse(again)).toBeLessThanOrEqual(NOW + 30 * 60_000);
  });
  it("then drives one rider alone", async () => {
    waiting = [rider("r1", 60)];
    await go();
    expect(runs).toEqual([{ driver: "d1", riders: ["r1"] }]);
  });
  it("drives people whose address the map couldn't find", async () => {
    waiting = [rider("typed", 20, { lat: null, lng: null }), rider("r2", 15)];
    await go();
    expect(runs[0].riders).toContain("typed");
  });
  it("skips a group no free car can hold, and drives the rest", async () => {
    waiting = [rider("big", 30, { group_size: 6 }), rider("a", 20), rider("b", 20)];
    await go();
    expect(runs[0].riders.sort()).toEqual(["a", "b"]);
    expect(waiting.map((r) => r.id)).toEqual(["big"]);
  });
  it("gives the riders to the next car when the first driver may not drive any more", async () => {
    waiting = [rider("a"), rider("b")];
    cars.push({ driver_id: "d2", seats: 4, back_at: null });
    // The database refuses the first car at the last moment, and leaves it out from then on.
    const real = service.rpc;
    (service as { rpc: unknown }).rpc = async (fn: string, args: Record<string, unknown>) => {
      if (fn === "ride_reserve_run" && args.p_driver_id === "d1") { cars = cars.filter((c) => c.driver_id !== "d1"); return { data: null, error: null }; }
      return real(fn, args);
    };
    await go();
    (service as { rpc: unknown }).rpc = real;
    expect(runs.map((r) => r.driver)).toEqual(["d2"]);
    expect(waiting).toEqual([]);
  });
  it("looks again when someone else got the car first, but not forever", async () => {
    waiting = [rider("a"), rider("b")];
    lose = 1;
    await go();
    expect(runs).toHaveLength(1);
    waiting = [rider("c"), rider("d")]; cars = [{ driver_id: "d3", seats: 4, back_at: null }]; lose = 1000; calls = [];
    await go();
    expect(calls.length).toBeLessThan(100);
  });
  it.each(["ride_dispatch_input", "ride_reserve_run", "ride_claim_match", "ride_set_back"])("never fails the page when %s doesn't answer", async (fn) => {
    waiting = [rider("a"), rider("b")];
    broken = fn;
    await expect(go()).resolves.toBeUndefined();
    await expect(matchIfDue(service as never, "e1")).resolves.toBeUndefined();
  });
});
