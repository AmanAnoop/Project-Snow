export interface EventTimes {
  starts_at: string;
  ends_at: string | null;
}

/** An event with no end time is treated as lasting this long. */
const DEFAULT_EVENT_HOURS = 4;

export function eventEndsAt(event: EventTimes): Date {
  if (event.ends_at) return new Date(event.ends_at);
  return new Date(new Date(event.starts_at).getTime() + DEFAULT_EVENT_HOURS * 3600_000);
}

/** Started and not yet over. */
export function isEventHappeningNow(event: EventTimes, now = new Date()): boolean {
  return new Date(event.starts_at) <= now && eventEndsAt(event) > now;
}

/** Check-in opens an hour before the start and stays open until the end. */
export function isCheckInOpen(event: EventTimes, now = new Date()): boolean {
  const opens = new Date(new Date(event.starts_at).getTime() - 3600_000);
  return opens <= now && eventEndsAt(event) > now;
}

/** Minutes the time zone is ahead of UTC at this moment (Chicago in winter: -360). */
function zoneOffsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** Largest number of weeks a repeating event can be created for at once. */
export const MAX_WEEKLY_REPEATS = 26;

/**
 * Start and end times for an event that repeats every week, the first one
 * included. Keeps the same clock time in the chapter's time zone, also across
 * a daylight-saving change (a 7 PM meeting stays at 7 PM).
 */
export function weeklyOccurrences(
  startsAt: string,
  endsAt: string | null,
  count: number,
  timeZone: string,
): Array<{ starts_at: string; ends_at: string | null }> {
  const start = new Date(startsAt);
  const duration = endsAt ? new Date(endsAt).getTime() - start.getTime() : null;
  const total = Math.max(1, Math.min(MAX_WEEKLY_REPEATS, Math.floor(count)));
  const baseOffset = zoneOffsetMinutes(start, timeZone);
  const out: Array<{ starts_at: string; ends_at: string | null }> = [];
  for (let week = 0; week < total; week++) {
    const naive = new Date(start.getTime() + week * 7 * 86_400_000);
    const shift = (baseOffset - zoneOffsetMinutes(naive, timeZone)) * 60_000;
    const s = new Date(naive.getTime() + shift);
    out.push({ starts_at: s.toISOString(), ends_at: duration != null ? new Date(s.getTime() + duration).toISOString() : null });
  }
  return out;
}

/**
 * One-night helpers can work until six hours after the event, or after the
 * start when no end was set. Same rule as the database (migration 104).
 */
export function isHelperAccessOpen(event: EventTimes, now = new Date()): boolean {
  return new Date(event.ends_at ?? event.starts_at).getTime() + 6 * 3600_000 > now.getTime();
}
