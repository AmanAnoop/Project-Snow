import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const session = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null }));
vi.mock("@/lib/supabase/middleware", () => ({
  updateSupabaseSession: async () => ({ response: NextResponse.next(), latestCookies: [], user: session.user }),
  withSessionCookies: (response: NextResponse) => response,
}));
const menu = vi.hoisted(() => ({ extra: [] as string[] }));
vi.mock("@/lib/org-product", async (original) => {
  const real = await original<typeof import("@/lib/org-product")>();
  return {
    ...real,
    navForProduct: (product: Parameters<typeof real.navForProduct>[0]) => {
      const nav = real.navForProduct(product);
      return { ...nav, feature: [...nav.feature, ...menu.extra.map((href) => ({ href, label: href }))] };
    },
  };
});

import middleware from "@/middleware";
import {
  DEFAULT_FEATURE_FLAGS, OPT_IN_MODULES, ORG_MODULES_SETTINGS_KEY, RELEASE_SWITCHES, mergeFeatureFlags, resolveOrgFeatureFlags,
} from "@/lib/platform-feature-flags";
import { featureFlagForPath, isPathAllowedByFeatureFlags } from "@/lib/platform-feature-routes";
import { buildSidebarNavigation } from "@/lib/sidebar-navigation";

/** The list in the plan, written out so a switch can't be dropped or renamed unnoticed. */
const PLANNED = `fast_events short_menu officer_home action_search boards house_builder safe_rides sports_practice handoff_details
  recruitment_closeout absences good_standing room_draft shifts party_door safety_checkin chapter_service points_goals academics
  rush_kiosk bid_night location_checkin chapter_committees chat_extras task_builder case_extras file_requests billing_extras
  fundraising shared_events handoff_binder one_line_events dues_forecast alumni_help family_tree event_recap seat_preview
  chore_board study_checkin officer_ai native_app password_vault mailing_lists daily_games full_books sheets id_check outside_ai
  meals chapter_site`.split(/\s+/);

/** Every address that must stay hidden, written out for the same reason. */
const HIDDEN: Record<string, string[]> = {
  safe_rides: ["/ride", "/rides", "/api/rides"],
  absences: ["/absences", "/api/absences"],
  good_standing: ["/api/standing"],
  shifts: ["/shifts", "/api/shifts"],
  party_door: ["/g", "/api/party"],
  safety_checkin: ["/safe", "/safety", "/api/safety"],
  chapter_service: ["/service", "/api/service"],
  academics: ["/academics", "/api/academics"],
  rush_kiosk: ["/kiosk", "/api/kiosk"],
  chapter_committees: ["/committees", "/api/committees"],
  password_vault: ["/vault", "/api/vault"],
  mailing_lists: ["/lists", "/api/mailing-lists"],
  daily_games: ["/games", "/api/games"],
  full_books: ["/books", "/api/books"],
  sheets: ["/sheets", "/api/sheets"],
  outside_ai: ["/connections", "/api/mcp"],
  meals: ["/meals", "/api/meals"],
  chapter_site: ["/c", "/api/site"],
};

const chapterWith = (...names: string[]) => ({ [ORG_MODULES_SETTINGS_KEY]: Object.fromEntries(names.map((n) => [n, true])) });
const hidden = Object.entries(HIDDEN).flatMap(([name, paths]) => paths.map((path) => [name, path] as const));
const pages = hidden.map(([, path]) => path).filter((path) => !path.startsWith("/api/"));

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("release switches", () => {
  it("covers every planned feature, once", () => {
    expect([...RELEASE_SWITCHES].sort()).toEqual([...PLANNED].sort());
    expect(new Set(RELEASE_SWITCHES).size).toBe(50);
  });

  it.each(PLANNED)("%s is off by default", (name) => {
    expect(DEFAULT_FEATURE_FLAGS[name]).toBe(false);
    expect(resolveOrgFeatureFlags({}, [{}])[name]).toBe(false);
    // Settings saved before the switch existed don't mention it.
    expect(mergeFeatureFlags({ greekmatch: true, vendors: true })[name]).toBe(false);
  });

  it("turns on for one chapter only when the platform and that chapter are both on", () => {
    const chosen = RELEASE_SWITCHES.filter((name) => OPT_IN_MODULES.includes(name));
    for (const name of chosen) {
      expect(resolveOrgFeatureFlags({ [name]: true }, [{}])[name]).toBe(false);
      expect(resolveOrgFeatureFlags({}, [chapterWith(name)])[name]).toBe(false);
      const on = resolveOrgFeatureFlags({ [name]: true }, [chapterWith(name)]);
      expect(RELEASE_SWITCHES.filter((other) => on[other])).toEqual([name]);
    }
  });

  it("chooses every switch chapter by chapter, except the phone app", () => {
    expect(RELEASE_SWITCHES.filter((name) => !OPT_IN_MODULES.includes(name))).toEqual(["native_app"]);
  });

  it("leaves GreekMatch and the AI assistant off for a chapter that did not choose them", () => {
    const flags = resolveOrgFeatureFlags({}, [{}]);
    expect([flags.greekmatch, flags.ai_assistant]).toEqual([false, false]);
  });

  it("does not hide pages people use today", () => {
    const today = ["/events/new", "/housing", "/roster", "/club/committees", "/club/service-hours", "/study-hours", "/standings", "/standards",
      "/budget", "/reimbursements", "/coaches", "/risk", "/chats", "/api/events/rsvp", "/api/club/committees", "/api/standards", "/api/incidents/export"];
    for (const path of today) expect([path, isPathAllowedByFeatureFlags(path, resolveOrgFeatureFlags({}, [{}]))]).toEqual([path, true]);
  });
});

describe("a hidden feature", () => {
  let platform: Record<string, boolean>;
  let chapters: unknown[];
  let working: boolean;
  const open = (path: string) => middleware(new NextRequest(`https://t.test${path}`));

  beforeEach(() => {
    session.user = { id: "u1" };
    menu.extra = pages;
    platform = {};
    chapters = [{}];
    working = true;
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://placeholder.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "placeholder-service-key");
    vi.stubEnv("PLATFORM_FEATURE_FLAGS", "");
    vi.stubGlobal("fetch", async (url: string) => working
      ? Response.json(url.includes("platform_settings") ? [{ value: platform }] : chapters.map((settings) => ({ organizations: { settings } })))
      : new Response("down", { status: 500 }));
  });

  const refused = async (path: string) => {
    const response = await open(path);
    if (path.startsWith("/api/")) expect([path, response.status]).toEqual([path, 403]);
    else expect([path, response.headers.get("location")]).toEqual([path, "https://t.test/home"]);
  };

  it.each(hidden)("%s: %s is refused by direct address", async (name, path) => {
    expect(featureFlagForPath(path)).toBe(name);
    await refused(path);
    await refused(`${path}/anything/below`);
  });

  it("is refused when only the platform or only the chapter has it on", async () => {
    platform = Object.fromEntries(RELEASE_SWITCHES.map((n) => [n, true]));
    // /ride is the one address a guest from another chapter uses (#271): each ride route checks the event's own chapter.
    for (const [, path] of hidden.filter(([, p]) => p !== "/ride")) await refused(path);
    expect((await open("/ride")).headers.get("location")).toBeNull();
    platform = {};
    chapters = [chapterWith(...RELEASE_SWITCHES)];
    for (const [, path] of hidden) await refused(path);
  });

  it("is refused when the switches can't be read", async () => {
    platform = Object.fromEntries(RELEASE_SWITCHES.map((n) => [n, true]));
    chapters = [chapterWith(...RELEASE_SWITCHES)];
    working = false;
    for (const [, path] of hidden) await refused(path);
  });

  it("opens once the platform and the chapter both have it on", async () => {
    platform = Object.fromEntries(RELEASE_SWITCHES.map((n) => [n, true]));
    chapters = [chapterWith(...RELEASE_SWITCHES)];
    for (const [, path] of hidden) {
      const response = await open(path);
      expect([path, response.status, response.headers.get("location")]).toEqual([path, 200, null]);
    }
  });

  it("does not open for someone who is signed out", async () => {
    session.user = null;
    for (const [, path] of hidden) {
      const response = await open(path);
      if (path.startsWith("/api/")) expect([path, response.status]).toEqual([path, 401]);
      else expect([path, response.headers.get("location")]).toEqual([path, expect.stringContaining("/onboarding")]);
    }
  });

  it("is missing from the menu until it is on", () => {
    const links = (featureFlags?: Record<string, boolean>) =>
      buildSidebarNavigation("club", { featureFlags }).flatMap((section) => section.items.map((item) => item.href)).filter((href) => pages.includes(href));
    expect(links()).toEqual([]);
    expect(links(resolveOrgFeatureFlags({}, [{}]))).toEqual([]);
    const on = resolveOrgFeatureFlags(Object.fromEntries(RELEASE_SWITCHES.map((n) => [n, true])), [chapterWith(...RELEASE_SWITCHES)]);
    expect(links(on).sort()).toEqual([...pages].sort());
  });
});
