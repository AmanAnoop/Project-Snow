import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const state = vi.hoisted(() => ({ user: null as { id: string } | null, checked: [] as string[], platform: true }));
vi.mock("@/lib/supabase/middleware", () => ({
  updateSupabaseSession: async () => ({ response: NextResponse.next(), latestCookies: [], user: state.user }),
  withSessionCookies: (response: NextResponse) => response,
}));
// Off for every chapter this person belongs to.
vi.mock("@/lib/module-access", () => ({ isModulePathAllowedForUser: async (path: string) => { state.checked.push(path); return !/^\/(api\/)?rides?(\/|$)/.test(path); }, isOnForPlatform: async (flag: string) => flag === "safe_rides" && state.platform }));
import middleware from "@/middleware";
import { filterHrefsByFeatureFlags } from "@/lib/platform-feature-routes";
import { GREEK_FEATURE_NAV, SPORTS_FEATURE_NAV } from "@/lib/org-product";
import { DEFAULT_FEATURE_FLAGS } from "@/lib/platform-feature-flags";

const open = (path: string) => middleware(new NextRequest(`https://t.test${path}`));
const PUBLIC = ["/ride", "/ride/group", "/ride/driver", "/api/rides/public/open", "/api/rides/public/status"];
const OFFICERS = ["/rides", "/rides/11111111-1111-4111-8111-111111111111", "/api/rides", "/api/rides/events/x", "/api/rides/publicity", "/riders"];
beforeEach(() => { state.user = null; state.checked = []; state.platform = true; });

describe("getting a ride home", () => {
  it.each(PUBLIC)("%s opens without signing in", async (path) => {
    const res = await open(path);
    expect([res.status, res.headers.get("location")]).toEqual([200, null]);
  });
  it.each(PUBLIC)("%s opens for a member of a chapter without Safe Rides, who is a guest here", async (path) => {
    state.user = { id: "u1" };
    const res = await open(path);
    expect([res.status, res.headers.get("location")]).toEqual([200, null]);
    expect(state.checked).toEqual([]);
  });
  it.each(OFFICERS)("%s still asks for a sign-in", async (path) => {
    const res = await open(path);
    expect(path.startsWith("/api/") ? res.status : new URL(res.headers.get("location")!).pathname).toBe(path.startsWith("/api/") ? 401 : "/onboarding");
  });
  it.each(PUBLIC)("%s is shut for everyone while the platform has Safe Rides off", async (path) => {
    state.platform = false;
    const api = path.startsWith("/api/");
    const out = await open(path);
    expect(api ? out.status : new URL(out.headers.get("location")!).pathname).toBe(api ? 401 : "/onboarding");
    state.user = { id: "u1" };
    const inside = await open(path);
    expect(api ? inside.status : inside.headers.get("location")).toBe(api ? 403 : "https://t.test/home");
  });
  it("an officer's pages still follow their own chapter's switch", async () => {
    state.user = { id: "u1" };
    expect((await open("/rides")).headers.get("location")).toBe("https://t.test/home");
    expect((await open("/api/rides/events/x")).status).toBe(403);
  });
});

it("Safe rides is in the menu only where the switch is on", () => {
  for (const nav of [GREEK_FEATURE_NAV, SPORTS_FEATURE_NAV]) {
    const hrefs = nav.map((item) => item.href);
    expect(hrefs).toContain("/rides");
    expect(filterHrefsByFeatureFlags(hrefs, DEFAULT_FEATURE_FLAGS)).not.toContain("/rides");
    expect(filterHrefsByFeatureFlags(hrefs, { ...DEFAULT_FEATURE_FLAGS, safe_rides: true })).toContain("/rides");
  }
});
