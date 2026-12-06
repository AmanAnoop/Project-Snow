import { describe, expect, it } from "vitest";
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
