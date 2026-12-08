/**
 * The one place dates and times are formatted and "today" is decided.
 *
 * Every chapter lives in one time zone (`organizations.timezone`, default
 * America/Chicago). Servers run in UTC and browsers can be anywhere, so code
 * must never use `new Date().toISOString().slice(0, 10)` or a bare
 * `toLocaleString()` to decide which day something is on. Use these helpers.
 *
 * Pure (no next/headers), so it works in client and server code and in tests.
 */

export const DEFAULT_TIME_ZONE = "America/Chicago";

export function isValidTimeZone(value: string | null | undefined): value is string {
  if (!value || value.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The org's zone if valid, else the default. */
export function resolveTimeZone(value: string | null | undefined): string {
  return isValidTimeZone(value) ? value : DEFAULT_TIME_ZONE;
}

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

/** A date-only string ("2026-10-22") has no zone: it is that calendar day. */
function isDateOnly(value: string | Date): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Calendar day (YYYY-MM-DD) an instant falls on in a zone. */
export function dateKeyInZone(value: string | Date, timeZone: string = DEFAULT_TIME_ZONE): string {
  if (isDateOnly(value)) return value;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: resolveTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(toDate(value));
}

/** Today's calendar day in a zone. */
export function todayInZone(timeZone: string = DEFAULT_TIME_ZONE, now: Date = new Date()): string {
  return dateKeyInZone(now, timeZone);
}

/** Add whole days to a YYYY-MM-DD key (calendar arithmetic, no zone). */
export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function keyToUtcMs(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Days from `fromKey` to `toKey` (calendar days, may be negative). */
export function daysBetweenKeys(fromKey: string, toKey: string): number {
  return Math.round((keyToUtcMs(toKey) - keyToUtcMs(fromKey)) / 86_400_000);
}

/** True when the instant falls on today's calendar day in the zone. */
export function isTodayInZone(value: string | Date, timeZone: string = DEFAULT_TIME_ZONE, now: Date = new Date()): boolean {
  return dateKeyInZone(value, timeZone) === todayInZone(timeZone, now);
}

/** Has a date-only due date passed (the whole day is over in the zone)? */
export function isPastDateKey(dateKey: string | null | undefined, timeZone: string = DEFAULT_TIME_ZONE, now: Date = new Date()): boolean {
  if (!dateKey) return false;
  return todayInZone(timeZone, now) > String(dateKey).slice(0, 10);
}

type FormatStyle = "date" | "dateShort" | "time" | "dateTime" | "weekdayDateTime" | "monthYear";

const STYLES: Record<FormatStyle, Intl.DateTimeFormatOptions> = {
  date: { month: "short", day: "numeric", year: "numeric" },
  dateShort: { month: "short", day: "numeric" },
  time: { hour: "numeric", minute: "2-digit" },
  dateTime: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
  weekdayDateTime: { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
  monthYear: { month: "long", year: "numeric" },
};

/**
 * Format an instant in a zone. Date-only strings are formatted as that
 * calendar day (never shifted by a zone).
 */
export function formatInZone(
  value: string | Date | null | undefined,
  style: FormatStyle = "dateTime",
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  if (value == null || value === "") return "";
  if (isDateOnly(value)) {
    const [y, m, d] = value.split("-").map(Number);
    const opts = { ...STYLES[style] };
    delete opts.hour;
    delete opts.minute;
    return new Intl.DateTimeFormat("en-US", { ...opts, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
  }
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { ...STYLES[style], timeZone: resolveTimeZone(timeZone) }).format(date);
}

/** "Thu, Oct 22, 1:30 PM" — or "…, 1:30 – 4:00 PM" with an end time on the same day. */
export function formatEventWhen(
  startsAt: string,
  endsAt: string | null | undefined,
  timeZone: string = DEFAULT_TIME_ZONE,
): string {
  const start = formatInZone(startsAt, "weekdayDateTime", timeZone);
  if (!endsAt) return start;
  if (dateKeyInZone(startsAt, timeZone) === dateKeyInZone(endsAt, timeZone)) {
    return `${start} – ${formatInZone(endsAt, "time", timeZone)}`;
  }
  return `${start} – ${formatInZone(endsAt, "weekdayDateTime", timeZone)}`;
}

/** Day of week (0 = Sunday) of a YYYY-MM-DD key. */
export function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
