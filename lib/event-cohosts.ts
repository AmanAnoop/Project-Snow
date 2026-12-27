import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { flagsFromEnv, mergeFeatureFlags, resolveOrgFeatureFlags } from "@/lib/platform-feature-flags";

/**
 * Co-hosts of an event: other chapters on TouseOS, kept in
 * `events.co_host_org_ids`. It is a label ("With Alpha Phi") for the chapter's
 * own people. A co-host chapter gets no access to the event and isn't told.
 */
export const MAX_CO_HOSTS = 5;
/** The kinds of chapter the interchapter directory already lists by name. */
const CAN_CO_HOST = ["fraternity", "sorority"];

const ids = z.array(z.string().uuid()).max(MAX_CO_HOSTS);

/**
 * Whether this chapter can name co-hosts: a fraternity or sorority with the
 * shared events module (`interchapter`) on, which is what the directory is
 * part of. Null when that can't be read.
 */
export async function coHostsOn(service: SupabaseClient, orgId: string): Promise<boolean | null> {
  // Read here rather than with getStoredFeatureFlags, which answers a failed read with the defaults.
  const [stored, org] = await Promise.all([
    service.from("platform_settings").select("value").eq("key", "feature_flags").maybeSingle(),
    service.from("organizations").select("type, settings").eq("id", orgId).maybeSingle(),
  ]);
  if (stored.error || org.error) return null;
  const value = stored.data?.value;
  const flags = value && typeof value === "object" ? mergeFeatureFlags(value as Record<string, boolean>) : flagsFromEnv();
  return Boolean(org.data) && CAN_CO_HOST.includes(String(org.data!.type)) && resolveOrgFeatureFlags(flags, [org.data!.settings]).interchapter === true;
}

/** Names of the co-hosts, in the order they were picked. Ids that aren't listed chapters are left out. */
export async function coHostsOf(service: SupabaseClient, value: unknown): Promise<Array<{ id: string; name: string }> | null> {
  const wanted = Array.isArray(value) ? [...new Set(value.map(String))].slice(0, MAX_CO_HOSTS) : [];
  if (wanted.length === 0) return [];
  const { data, error } = await service.from("organizations").select("id, name").in("id", wanted).in("type", CAN_CO_HOST);
  if (error) return null;
  const names = new Map((data ?? []).map((o) => [String(o.id), String(o.name)]));
  return wanted.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! }));
}

/** Checks the co-hosts sent with a new event, from either form. Only real chapters, never your own, and only where co-hosts are on. */
export async function readCoHosts(
  service: () => Promise<SupabaseClient>,
  orgId: string,
  value: unknown,
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string; status: number }> {
  if (value == null) return { ok: true, ids: [] };
  const parsed = ids.safeParse(value);
  if (!parsed.success) return { ok: false, error: `Pick up to ${MAX_CO_HOSTS} co-host chapters from the list.`, status: 400 };
  const wanted = [...new Set(parsed.data)];
  if (wanted.length === 0) return { ok: true, ids: [] };
  if (wanted.includes(orgId)) return { ok: false, error: "Your own chapter is already the host.", status: 400 };
  const db = await service();
  const [on, found] = await Promise.all([coHostsOn(db, orgId), coHostsOf(db, wanted)]);
  if (on === null || !found) return { ok: false, error: "Couldn't check the co-host. Try again.", status: 503 };
  if (!on) return { ok: false, error: "Co-hosts aren't turned on for this chapter. Remove them, then publish.", status: 403 };
  if (found.length < wanted.length) return { ok: false, error: "That co-host isn't on TouseOS any more. Pick another chapter.", status: 400 };
  return { ok: true, ids: wanted };
}

/** The same co-hosts, whatever the order. */
export function sameCoHosts(a: unknown, b: unknown): boolean {
  const key = (v: unknown) => (Array.isArray(v) ? v.map(String).sort().join() : "");
  return key(a) === key(b);
}
