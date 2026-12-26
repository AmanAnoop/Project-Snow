import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pnmInviteUrl } from "@/lib/pnm-invite";

const NAMES = ["NEXT_PUBLIC_APP_URL", "APP_URL", "VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_URL"];
beforeEach(() => { for (const n of NAMES) vi.stubEnv(n, ""); vi.stubEnv("NODE_ENV", "production"); });
afterEach(() => vi.unstubAllEnvs());

describe("recruit invite links", () => {
  it("use the site's address", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://touse.example/");
    expect(pnmInviteUrl("abc")).toBe("https://touse.example/pnm-event/abc");
  });

  it("never point at localhost in production", () => {
    expect(() => pnmInviteUrl("abc")).toThrow("NEXT_PUBLIC_APP_URL");
    expect(() => pnmInviteUrl("abc", "http://localhost:3000")).toThrow("NEXT_PUBLIC_APP_URL");
  });

  it("skip a local setting for the deployment's address", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "touse.example");
    expect(pnmInviteUrl("abc")).toBe("https://touse.example/pnm-event/abc");
  });
});
