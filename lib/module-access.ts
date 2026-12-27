import { flagsFromEnv, mergeFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";
import { featureFlagForPath } from "@/lib/platform-feature-routes";

/**
 * Server-side module gate, called from middleware for pages and API routes.
 * Uses plain fetch so it runs in the middleware runtime. Only paths that
 * belong to a flagged module cost a lookup.
 *
 * A module is available to a user when the platform has not switched it off
 * and one of the organizations they belong to has it available.
 */
export async function isModulePathAllowedForUser(pathname: string, userId: string): Promise<boolean> {
  const flag = featureFlagForPath(pathname);
  if (!flag) return true;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    // Without a database lookup, fall back to defaults with no organization opt-ins.
    return resolveOrgFeatureFlags(flagsFromEnv(), [{}])[flag] !== false;
  }

  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  try {
    const [platformRes, orgsRes] = await Promise.all([
      fetch(`${url}/rest/v1/platform_settings?key=eq.feature_flags&select=value`, { headers, cache: "no-store" }),
      fetch(
        `${url}/rest/v1/org_members?user_id=eq.${encodeURIComponent(userId)}&status=not.in.(removed,pending_invite)&select=organizations(settings)`,
        { headers, cache: "no-store" },
      ),
    ]);
    if (!platformRes.ok || !orgsRes.ok) throw new Error("flag lookup failed");

    const platformRows = (await platformRes.json()) as Array<{ value?: Record<string, boolean> }>;
    const memberships = (await orgsRes.json()) as Array<{ organizations?: { settings?: unknown } | null }>;
    const platformFlags = platformRows[0]?.value ? mergeFeatureFlags(platformRows[0].value) : flagsFromEnv();
    const orgSettings = memberships.map((m) => m.organizations?.settings ?? {});

    return resolveOrgFeatureFlags(platformFlags, orgSettings.length ? orgSettings : [{}])[flag] !== false;
  } catch {
    return resolveOrgFeatureFlags(flagsFromEnv(), [{}])[flag] !== false;
  }
}

/** Whether the platform has a switch on, whatever any chapter chose. Off when it can't be read. */
export async function isOnForPlatform(flag: string): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return flagsFromEnv()[flag] === true;
  try {
    const res = await fetch(`${url}/rest/v1/platform_settings?key=eq.feature_flags&select=value`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: "no-store",
    });
    if (!res.ok) return false;
    const rows = (await res.json()) as Array<{ value?: Record<string, boolean> }>;
    return (rows[0]?.value ? mergeFeatureFlags(rows[0].value) : flagsFromEnv())[flag] === true;
  } catch {
    return false;
  }
}
