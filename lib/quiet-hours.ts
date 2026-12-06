/**
 * Quiet hours for text messages: nothing is sent between 9pm and 9am where
 * the recipients are.
 *
 * The server runs in UTC, so the hour must be worked out in a named time
 * zone. With the chapter's zone we use it. Without one we only send when it
 * is daytime on both US coasts, which is the safe reading of the rule.
 */
const FALLBACK_ZONES = ["America/New_York", "America/Los_Angeles"];

export function hourInTimeZone(date: Date, timeZone: string): number {
  try {
    const hour = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(date);
    const n = Number(hour);
    return Number.isFinite(n) ? n % 24 : NaN;
  } catch {
    return NaN; // unknown zone name
  }
}

function quietAt(hour: number, quietStart: number, quietEnd: number): boolean {
  if (quietStart > quietEnd) return hour >= quietStart || hour < quietEnd;
  return hour >= quietStart && hour < quietEnd;
}

export function isWithinQuietHours(
  date: Date,
  timeZone?: string | null,
  quietStart = 21,
  quietEnd = 9,
): boolean {
  const zoneHour = timeZone ? hourInTimeZone(date, timeZone) : NaN;
  if (Number.isFinite(zoneHour)) return quietAt(zoneHour, quietStart, quietEnd);
  return FALLBACK_ZONES.some((zone) => quietAt(hourInTimeZone(date, zone), quietStart, quietEnd));
}
