import type { SupabaseClient } from "@supabase/supabase-js";

export const DEFAULT_FEATURE_FLAGS: Record<string, boolean> = {
  greekmatch: true,
  interchapter: true,
  ai_assistant: true,
  stripe_payments: true,
  social_content_pack: true,
  university_admin: true,
  vendors: true,
};

/**
 * Modules that stay hidden unless they are switched on for a specific
 * organization (organizations.settings.platform_modules). The platform-wide
 * flag above still works as a global kill switch for them.
 *
 * To cut another module for v1: give it a flag above, list its routes in
 * lib/platform-feature-routes.ts, and add the flag here.
 */
export const OPT_IN_MODULES: readonly string[] = [
  "greekmatch",
  "interchapter",
  "ai_assistant",
  "university_admin",
  "vendors",
];

/** Key inside organizations.settings. Platform-owned: only the platform admin API writes it. */
export const ORG_MODULES_SETTINGS_KEY = "platform_modules";

function orgModuleOverrides(settings: unknown): Record<string, unknown> {
  if (!settings || typeof settings !== "object") return {};
  const raw = (settings as Record<string, unknown>)[ORG_MODULES_SETTINGS_KEY];
  return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
}

/**
 * Effective flags for a user, given the platform-wide flags and the settings
 * of the organization(s) they are acting in.
 *  - platform flag false  -> off for everyone
 *  - opt-in module        -> on only if an organization has it set to true
 *  - any other module     -> on unless every organization has it set to false
 */
export function resolveOrgFeatureFlags(
  platformFlags: Record<string, boolean>,
  orgSettingsList: unknown[],
): Record<string, boolean> {
  const platform = mergeFeatureFlags(platformFlags);
  const overrides = orgSettingsList.map(orgModuleOverrides);
  const resolved: Record<string, boolean> = {};
  for (const flag of Object.keys(platform)) {
    if (platform[flag] === false) {
      resolved[flag] = false;
    } else if (OPT_IN_MODULES.includes(flag)) {
      resolved[flag] = overrides.some((o) => o[flag] === true);
    } else {
      resolved[flag] = overrides.length === 0 || overrides.some((o) => o[flag] !== false);
    }
  }
  return resolved;
}

const SETTINGS_KEY = "feature_flags";

export function mergeFeatureFlags(
  stored: Record<string, boolean> | null | undefined,
): Record<string, boolean> {
  return { ...DEFAULT_FEATURE_FLAGS, ...(stored ?? {}) };
}

export function flagsFromEnv(): Record<string, boolean> {
  const raw = process.env.PLATFORM_FEATURE_FLAGS ?? "";
  if (!raw.trim()) return { ...DEFAULT_FEATURE_FLAGS };
  try {
    return mergeFeatureFlags(JSON.parse(raw) as Record<string, boolean>);
  } catch {
    return { ...DEFAULT_FEATURE_FLAGS };
  }
}

export async function getStoredFeatureFlags(
  service: SupabaseClient,
): Promise<Record<string, boolean>> {
  const { data } = await service
    .from("platform_settings")
    .select("value")
    .eq("key", SETTINGS_KEY)
    .maybeSingle();

  if (!data?.value || typeof data.value !== "object") {
    return flagsFromEnv();
  }
  return mergeFeatureFlags(data.value as Record<string, boolean>);
}

export async function saveFeatureFlags(
  service: SupabaseClient,
  flags: Record<string, boolean>,
): Promise<{ error?: string }> {
  const merged = mergeFeatureFlags(flags);
  const { error } = await service.from("platform_settings").upsert({
    key: SETTINGS_KEY,
    value: merged,
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: error.message };
  return {};
}

export function isOrgSuspended(settings: unknown): boolean {
  if (!settings || typeof settings !== "object") return false;
  return Boolean((settings as Record<string, unknown>).platform_suspended);
}
