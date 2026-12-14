import { afterEach, describe, expect, it } from "vitest";
import {
  enabledOAuthProviders,
  isOAuthProviderEnabled,
  requestOrigin,
  safeNextPath,
} from "@/lib/auth-providers";

const req = (url: string, headers: Record<string, string> = {}) => ({ url, headers: new Headers(headers) });

describe("social sign-in providers", () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_APPLE_SIGNIN_ENABLED;
  });

  it("offers Google only by default", () => {
    expect(enabledOAuthProviders()).toEqual(["google"]);
    expect(isOAuthProviderEnabled("google")).toBe(true);
    expect(isOAuthProviderEnabled("apple")).toBe(false);
  });

  it("offers Apple only when the flag is exactly true", () => {
    process.env.NEXT_PUBLIC_APPLE_SIGNIN_ENABLED = "1";
    expect(isOAuthProviderEnabled("apple")).toBe(false);
    process.env.NEXT_PUBLIC_APPLE_SIGNIN_ENABLED = "true";
    expect(isOAuthProviderEnabled("apple")).toBe(true);
  });

  it("rejects unknown and missing providers", () => {
    expect(isOAuthProviderEnabled("facebook")).toBe(false);
    expect(isOAuthProviderEnabled(null)).toBe(false);
  });
});

describe("post-login destination", () => {
  it("keeps same-site paths", () => {
    expect(safeNextPath("/payments?tab=mine", "/home")).toBe("/payments?tab=mine");
  });

  it("falls back for anything that could leave the site", () => {
    for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "payments"]) {
      expect(safeNextPath(bad, "/home")).toBe("/home");
    }
  });
});

describe("request origin", () => {
  it("uses the forwarded host behind the proxy", () => {
    const r = req("http://10.0.0.5:3000/api/auth/oauth", {
      "x-forwarded-host": "touse-os.vercel.app",
      "x-forwarded-proto": "https",
    });
    expect(requestOrigin(r)).toBe("https://touse-os.vercel.app");
  });

  it("uses the URL's own origin locally", () => {
    expect(requestOrigin(req("http://localhost:3000/api/auth/oauth?provider=google"))).toBe("http://localhost:3000");
  });
});
