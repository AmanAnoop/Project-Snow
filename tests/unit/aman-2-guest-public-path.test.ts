import { describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/supabase/middleware", () => ({
  updateSupabaseSession: async () => ({ response: NextResponse.next(), latestCookies: [], user: null }),
  withSessionCookies: (response: NextResponse) => response,
}));

import middleware from "@/middleware";

const open = (path: string) => middleware(new NextRequest(`https://t.test${path}`));

describe("signed-out guests", () => {
  it("reach the guest reply route, which checks the switch and the event itself", async () => {
    const res = await open("/api/events/guest-reply?event_id=x");
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it("still can't reach the officer guest list or other event routes", async () => {
    expect((await open("/api/events/abc/guests")).status).toBe(401);
    expect((await open("/api/events")).status).toBe(401);
  });
});
