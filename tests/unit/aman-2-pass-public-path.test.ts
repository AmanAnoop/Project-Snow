import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const state = vi.hoisted(() => ({ user: null as { id: string } | null, checked: [] as string[], platform: true }));
vi.mock("@/lib/supabase/middleware", () => ({
  updateSupabaseSession: async () => ({ response: NextResponse.next(), latestCookies: [], user: state.user }),
  withSessionCookies: (response: NextResponse) => response,
}));
// Off for every chapter this person belongs to.
vi.mock("@/lib/module-access", () => ({ isModulePathAllowedForUser: async (path: string) => { state.checked.push(path); return !/^\/(g|api\/party)(\/|$)/.test(path); }, isOnForPlatform: async (flag: string) => flag === "party_door" && state.platform }));
import middleware from "@/middleware";

const open = (path: string) => middleware(new NextRequest(`https://t.test${path}`));
const PASS = ["/g/abc", "/g/join/abc", "/api/party/invite", "/api/party/pass", "/api/party/pass/home"];
beforeEach(() => { state.user = null; state.checked = []; state.platform = true; });

it.each(PASS)("%s opens without an account, and for a member of a chapter without the party door", async (path) => {
  for (const user of [null, { id: "u1" }]) {
    state.user = user;
    const res = await open(path);
    expect([res.status, res.headers.get("location")]).toEqual([200, null]);
  }
  expect(state.checked).toEqual([]);
});
it.each(["/api/party/guests/x/pass", "/api/party/passes", "/api/party/pass/other", "/gallery"])("%s still asks for a sign-in", async (path) => {
  const res = await open(path);
  expect(path.startsWith("/api/") ? res.status : new URL(res.headers.get("location")!).pathname).toBe(path.startsWith("/api/") ? 401 : "/onboarding");
});
it.each(PASS)("%s is shut while the platform has the party door off", async (path) => {
  state.platform = false;
  const res = await open(path);
  expect(path.startsWith("/api/") ? res.status : new URL(res.headers.get("location")!).pathname).toBe(path.startsWith("/api/") ? 401 : "/onboarding");
});
