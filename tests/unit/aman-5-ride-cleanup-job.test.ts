import { afterEach, beforeEach, expect, it, vi } from "vitest";

const job = vi.hoisted(() => ({ points: (() => Promise.resolve({ data: 2, error: null })) as () => Promise<unknown>, cleanup: { data: { closed: 1, phones: 0, nights: 0 }, error: null } as object, asked: [] as string[] }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({
  rpc: (fn: string) => { job.asked.push(fn); return fn === "ride_clean_up" ? Promise.resolve(job.cleanup) : fn === "ride_award_points" ? job.points() : Promise.resolve({ data: 0, error: null }); },
  from: () => { const q: Record<string, unknown> = {}; for (const m of ["insert", "update", "select", "eq", "is", "in", "order", "limit", "range", "lt"]) q[m] = () => q; q.single = async () => ({ data: { id: "run" }, error: null }); q.then = (done: (v: unknown) => void) => done({ data: [], error: null }); return q; },
}) }));
import { GET } from "@/app/api/cron/ride-cleanup/route";

const run = () => GET(new Request("https://t.test/api/cron/ride-cleanup", { headers: { Authorization: "Bearer secret" } }));
beforeEach(() => {
  Object.assign(job, { points: () => Promise.resolve({ data: 2, error: null }), cleanup: { data: { closed: 1, phones: 0, nights: 0 }, error: null }, asked: [] });
  vi.stubEnv("CRON_SECRET", "secret"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

it("cleans up first, then gives points", async () => {
  const res = await run();
  expect([res.status, await res.json()]).toEqual([200, { closed: 1, phones: 0, nights: 0, points: 2 }]);
  expect(job.asked.slice(0, 2)).toEqual(["ride_clean_up", "ride_award_points"]);
});
it.each([["throws", () => { throw new Error("no connection"); }], ["fails", () => Promise.resolve({ data: null, error: { message: "down" } })], ["is lost", () => Promise.reject(new Error("reset"))]])("has already cleaned up when the points call %s, and the job says it failed", async (_what, points) => {
  job.points = points as () => Promise<unknown>;
  expect((await run()).status).toBe(500);
  expect(job.asked[0]).toBe("ride_clean_up");
});
it("has already cleaned up when the points call never answers, and the job still ends", async () => {
  vi.useFakeTimers();
  job.points = () => new Promise(() => {});
  const answer = run();
  await vi.advanceTimersByTimeAsync(20_000);
  expect((await answer).status).toBe(500);
  expect(job.asked[0]).toBe("ride_clean_up");
});
