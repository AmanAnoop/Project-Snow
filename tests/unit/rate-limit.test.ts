import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rateLimit } from "@/lib/rate-limit";

describe("rateLimit", () => {
  it("allows up to the limit, then blocks until the window ends", () => {
    const opts = { limit: 3, windowMs: 1000 };
    const t = 1_000_000;
    expect(rateLimit("k1", opts, t).ok).toBe(true);
    expect(rateLimit("k1", opts, t + 1).ok).toBe(true);
    expect(rateLimit("k1", opts, t + 2).ok).toBe(true);
    const blocked = rateLimit("k1", opts, t + 3);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
    expect(rateLimit("k1", opts, t + 1001).ok).toBe(true);
  });

  it("keeps separate counts per key", () => {
    const opts = { limit: 1, windowMs: 1000 };
    expect(rateLimit("a", opts, 5).ok).toBe(true);
    expect(rateLimit("b", opts, 5).ok).toBe(true);
    expect(rateLimit("a", opts, 6).ok).toBe(false);
  });
});

describe("one limit for every server", () => {
  const opts = { limit: 3, windowMs: 60_000 };
  const from = (address: string) => new Request("https://t.test/api", { headers: { "x-forwarded-for": `${address}, 10.0.0.1` } });
  /** What the database holds, by the key it was sent (migration 321 has its own test). */
  let counts: Map<string, number>;
  let answer: "normal" | "error" | "throws";
  /** A server of its own: nothing in memory from the others. */
  async function startServer() {
    vi.resetModules();
    vi.doMock("@/lib/supabase/server", () => ({
      createServiceClient: async () => {
        if (answer === "throws") throw new Error("no database");
        return {
          rpc: (_name: string, a: { p_key: string; p_limit: number; p_seconds: number }) => {
            const query = {
              abortSignal: () => query,
              single: async () => {
                if (answer === "error") return { data: null, error: { message: "db failure" } };
                counts.set(a.p_key, (counts.get(a.p_key) ?? 0) + 1);
                const allowed = counts.get(a.p_key)! <= a.p_limit;
                return { data: { allowed, retry_after: allowed ? 0 : a.p_seconds }, error: null };
              },
            };
            return query;
          },
        };
      },
    }));
    return import("@/lib/rate-limit");
  }
  beforeEach(() => {
    counts = new Map();
    answer = "normal";
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { vi.doUnmock("@/lib/supabase/server"); vi.restoreAllMocks(); });

  it("two servers share it", async () => {
    const [one, two] = [await startServer(), await startServer()];
    expect(await one.limitRequest(from("1.1.1.1"), "form", opts)).toBeNull();
    expect(await two.limitRequest(from("1.1.1.1"), "form", opts)).toBeNull();
    expect(await one.limitRequest(from("1.1.1.1"), "form", opts)).toBeNull();
    // The fourth request, though only the second this server has seen.
    const refused = await two.limitRequest(from("1.1.1.1"), "form", opts);
    expect(refused?.status).toBe(429);
    expect(refused?.headers.get("Retry-After")).toBe("60");
    expect(await refused?.json()).toEqual({ error: "Too many requests. Try again in a minute." });
    expect(await two.limitRequest(from("2.2.2.2"), "form", opts)).toBeNull();
    expect(await two.limitRequest(from("1.1.1.1"), "other", opts)).toBeNull();
  });

  it("never sends the address or email itself", async () => {
    const { limitKey, limitRequest } = await startServer();
    await limitRequest(from("1.1.1.1"), "form", opts);
    await limitKey("sign-in", "pat@test.local", opts);
    expect([...counts.keys()].join()).toMatch(/^[0-9a-f]{64},[0-9a-f]{64}$/);
  });

  it("a burst on one server is stopped in memory, without asking the database", async () => {
    const { limitRequest } = await startServer();
    for (let i = 0; i < 10; i += 1) await limitRequest(from("1.1.1.1"), "form", opts);
    expect([...counts.values()]).toEqual([3]);
  });

  it.each(["error", "throws"] as const)("when the database %s, people still get in and each server keeps its own count", async (how) => {
    answer = how;
    const { limitRequest } = await startServer();
    for (let i = 0; i < 3; i += 1) expect(await limitRequest(from("1.1.1.1"), "form", opts)).toBeNull();
    expect((await limitRequest(from("1.1.1.1"), "form", opts))?.status).toBe(429);
  });

  it("says how long to wait when it is more than a minute", async () => {
    const { limitKey } = await startServer();
    const slow = { limit: 1, windowMs: 10 * 60_000 };
    await limitKey("sign-in", "a", slow);
    expect(await (await limitKey("sign-in", "a", slow))?.json()).toEqual({ error: "Too many requests. Try again in 10 minutes." });
  });
});

describe("signing in", () => {
  const signIn = vi.fn(async () => ({ error: { message: "Invalid login credentials" } }));
  async function route() {
    vi.resetModules();
    vi.doMock("@/lib/supabase/server", () => ({ createServiceClient: async () => { throw new Error("no database"); } }));
    vi.doMock("@/lib/supabase/route-handler", () => ({ createSupabaseRouteHandlerClient: async () => ({ auth: { signInWithPassword: signIn } }) }));
    vi.doMock("@/lib/supabase/public-config", () => ({ validateSupabaseServerConfig: () => ({ ok: true }) }));
    const { POST } = await import("@/app/api/auth/signin/route");
    return (email: string, address: string) => POST(new Request("https://t.test/api/auth/signin", {
      method: "POST", headers: { "x-forwarded-for": address }, body: JSON.stringify({ email, password: "wrong-password" }),
    }));
  }
  beforeEach(() => { signIn.mockClear(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { vi.doUnmock("@/lib/supabase/server"); vi.doUnmock("@/lib/supabase/route-handler"); vi.doUnmock("@/lib/supabase/public-config"); vi.restoreAllMocks(); });

  it("stops after ten tries at one account, however the email is typed", async () => {
    const attempt = await route();
    for (let i = 0; i < 10; i += 1) expect((await attempt(i % 2 ? "Pat@Test.local" : "pat@test.local", "3.3.3.3")).status).toBe(400);
    expect((await attempt("pat@test.local", "3.3.3.3")).status).toBe(429);
    expect(signIn).toHaveBeenCalledTimes(10);
    // The person themselves, somewhere else, is not locked out.
    expect((await attempt("pat@test.local", "4.4.4.4")).status).toBe(400);
  });

  it("lets a whole chapter sign in from one address", async () => {
    const attempt = await route();
    for (let i = 0; i < 200; i += 1) expect((await attempt(`member${i}@test.local`, "5.5.5.5")).status).toBe(400);
  });
});
