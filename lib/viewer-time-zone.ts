import { cookies } from "next/headers";

export const TIME_ZONE_COOKIE = "touse_tz";

/** True for a name the runtime accepts, such as "America/Chicago". */
export function isValidTimeZone(value: string | undefined | null): value is string {
  if (!value || value.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * The reader's time zone, reported by their browser (see TimeZoneSync).
 * The server runs in UTC, so times formatted there without this are wrong
 * for everyone outside UTC. Undefined until the browser has reported one.
 */
export async function viewerTimeZone(): Promise<string | undefined> {
  const raw = (await cookies()).get(TIME_ZONE_COOKIE)?.value;
  const decoded = raw ? decodeURIComponent(raw) : undefined;
  return isValidTimeZone(decoded) ? decoded : undefined;
}
