import { DEFAULT_FEATURE_FLAGS, RELEASE_SWITCHES, type ReleaseSwitch } from "@/lib/platform-feature-flags";

/**
 * Addresses that belong to a new feature alone. Never list a page people use
 * today: turning the switch off would take it away. Switches left out here
 * add to an existing page, and that page checks the switch.
 */
const RELEASE_SWITCH_ROUTES: Partial<Record<ReleaseSwitch, string[]>> = {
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

/** Routes gated by platform feature flags (prefix match). */
export const FEATURE_FLAG_ROUTE_PREFIXES: Record<keyof typeof DEFAULT_FEATURE_FLAGS, string[]> = {
  greekmatch: ["/greekmatch", "/api/greekmatch"],
  interchapter: ["/interchapter", "/api/interchapter"],
  ai_assistant: ["/ai-assistant", "/api/ai"],
  stripe_payments: ["/payments", "/finance", "/api/stripe/checkout", "/api/stripe/connect"],
  social_content_pack: ["/api/social/content-pack"],
  university_admin: ["/university-admin", "/api/university-admin"],
  vendors: ["/vendors", "/api/vendors"],
  ...Object.fromEntries(RELEASE_SWITCHES.map((name) => [name, RELEASE_SWITCH_ROUTES[name] ?? []])),
};

function matchesRoutePrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function featureFlagForPath(pathname: string): keyof typeof DEFAULT_FEATURE_FLAGS | null {
  for (const [flag, prefixes] of Object.entries(FEATURE_FLAG_ROUTE_PREFIXES) as Array<
    [keyof typeof DEFAULT_FEATURE_FLAGS, string[]]
  >) {
    if (prefixes.some((p) => matchesRoutePrefix(pathname, p))) return flag;
  }
  return null;
}

export function isPathAllowedByFeatureFlags(
  pathname: string,
  flags: Record<string, boolean>,
): boolean {
  const flag = featureFlagForPath(pathname);
  if (!flag) return true;
  return flags[flag] !== false;
}

export function filterHrefsByFeatureFlags(
  hrefs: string[],
  flags: Record<string, boolean>,
): string[] {
  return hrefs.filter((href) => isPathAllowedByFeatureFlags(href, flags));
}
