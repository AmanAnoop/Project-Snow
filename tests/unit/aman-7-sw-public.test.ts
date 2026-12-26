import { describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// Signed out: no user on any request.
vi.mock("@/lib/supabase/middleware", () => ({
  updateSupabaseSession: async () => ({ response: NextResponse.next(), latestCookies: [], user: null }),
  withSessionCookies: (response: Response) => response,
}));
vi.mock("@/lib/module-access", () => ({ isModulePathAllowedForUser: async () => true }));

import middleware from "@/middleware";

const open = (path: string) => middleware(new NextRequest(`https://t.test${path}`));

describe("what a signed-out phone can load", () => {
  it("reaches the service worker and the offline page without a redirect", async () => {
    for (const path of ["/sw.js", "/offline.html"]) {
      const res = await open(path);
      expect(res.headers.get("location"), path).toBeNull();
      expect(res.status, path).toBe(200);
    }
  });

  it("still sends signed-out people to sign in for everything else", async () => {
    expect((await open("/home")).headers.get("location")).toContain("/onboarding");
    expect((await open("/sw.js.map")).headers.get("location")).toContain("/onboarding");
    expect((await open("/offline.html/x")).headers.get("location")).toContain("/onboarding");
    expect((await open("/api/payments")).status).toBe(401);
  });
});
