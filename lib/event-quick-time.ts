/**
 * Quick times for the fast "New event" page: taps like "Fri 9 PM" and an end
 * that fills itself in. Times are read in the chapter's own time zone, never
 * the phone's or the server's.
 */
import { addDaysToKey, todayInZone, weekdayOfKey } from "@/lib/datetime";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Minutes the zone is ahead of UTC at this moment (Chicago in winter: -360). */
function offsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute"));
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** "2027-01-15", 21:00 in the chapter's zone → an ISO timestamp. */
export function wallTimeToIso(dateKey: string, hour: number, minute: number, timeZone: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, hour, minute);
  // Twice, so a time next to a daylight-saving change still lands right.
  let at = guess - offsetMinutes(new Date(guess), timeZone) * 60_000;
  at = guess - offsetMinutes(new Date(at), timeZone) * 60_000;
  return new Date(at).toISOString();
}

/**
 * "9", "9pm", "9:30 pm", "21:00" → hour and minute. Without am or pm, the
 * reading closer to the usual hour for this kind of event wins: "Sat 11" is
 * 11 AM for a tailgate and 11 PM for a party.
 */
function readClock(text: string, usualHour: number): { hour: number; minute: number } | null {
  const m = text.trim().replace(/\./g, "").match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  if (minute > 59 || hour > 23) return null;
  const half = m[3]?.[0];
  if (half) {
    if (hour < 1 || hour > 12) return null;
    if (half === "p" && hour < 12) hour += 12;
    if (half === "a" && hour === 12) hour = 0;
  } else if (hour >= 1 && hour <= 12 && !m[1].startsWith("0")) {
    const am = hour % 12;
    const pm = am + 12;
    const usual = usualHour * 60;
    hour = Math.abs(pm * 60 + minute - usual) <= Math.abs(am * 60 + minute - usual) ? pm : am;
  }
  return { hour, minute };
}

/** The next date on or after today (in the zone) that falls on this weekday. */
function nextWeekday(today: string, weekday: number): string {
  const ahead = (weekday - weekdayOfKey(today) + 7) % 7;
  return addDaysToKey(today, ahead);
}

/**
 * Reads what a person types or taps: "Fri 9 PM", "tonight 9", "tomorrow 8pm",
 * "1/15 7pm", "Jan 15 7:30pm". Null when it can't be read, or is in the past.
 */
export function parseQuickWhen(text: string, timeZone: string, now: Date = new Date(), usualHour = 21): string | null {
  const t = text.trim().toLowerCase().replace(/\b([ap])\.m\.?/g, "$1m").replace(/\s+/g, " ").replace(/,/g, "").replace(/\bat\b/g, "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const today = todayInZone(timeZone, now);
  let day: string | null = null;
  let rest = t;

  const word = t.match(/^(tonight|today|tomorrow|tmrw)\b\s*(.*)$/);
  const weekday = t.match(/^(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)[a-z]*\b\s*(.*)$/);
  const slash = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s+(.*)$/);
  const month = t.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\s+(.*)$/);

  if (word) {
    day = word[1] === "tomorrow" || word[1] === "tmrw" ? addDaysToKey(today, 1) : today;
    rest = word[2];
  } else if (weekday) {
    day = nextWeekday(today, DAYS.indexOf(weekday[1].slice(0, 3)));
    rest = weekday[2];
  } else if (slash || month) {
    const mo = slash ? Number(slash[1]) : MONTHS.indexOf(month![1]) + 1;
    const dd = slash ? Number(slash[2]) : Number(month![2]);
    if (mo < 1 || mo > 12 || dd < 1 || dd > 31) return null;
    let year = Number(today.slice(0, 4));
    if (slash?.[3]) year = slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3]);
    let key = `${year}-${String(mo).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    // A date already gone this year means next year, unless the year was given.
    if (!slash?.[3] && key < today) key = `${year + 1}${key.slice(4)}`;
    const check = new Date(`${key}T12:00:00Z`);
    if (check.getUTCMonth() + 1 !== mo) return null; // e.g. 2/30
    day = key;
    rest = slash ? slash[4] : month![3];
  }
  if (!day) return null;
  // A day with no time means the usual time for this kind of event.
  const clock = rest.trim()
    ? readClock(rest.replace(/\s*(pm|am)$/, "$1"), usualHour)
    : { hour: word?.[1] === "tonight" ? Math.max(usualHour, 18) : usualHour, minute: 0 };
  if (!clock) return null;
  const iso = wallTimeToIso(day, clock.hour, clock.minute, timeZone);
  // "Fri 9 PM" on a Friday after 9 PM means next Friday.
  if (weekday && new Date(iso).getTime() <= now.getTime()) {
    return wallTimeToIso(addDaysToKey(day, 7), clock.hour, clock.minute, timeZone);
  }
  return new Date(iso).getTime() > now.getTime() ? iso : null;
}

export interface QuickWhenChip {
  label: string;
  startsAt: string;
}

/**
 * One-tap times: tonight (if it is still ahead), tomorrow, and the coming
 * Thursday, Friday and Saturday, at the usual hour for this kind of event.
 */
export function quickWhenChips(timeZone: string, hour: number, minute = 0, now: Date = new Date()): QuickWhenChip[] {
  const today = todayInZone(timeZone, now);
  const clock = formatClock(hour, minute);
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const candidates: Array<[string, string]> = [
    [today, hour >= 17 ? "Tonight" : "Today"],
    [addDaysToKey(today, 1), "Tomorrow"],
    ...[4, 5, 6].map((weekday) => {
      const key = nextWeekday(addDaysToKey(today, 2), weekday);
      return [key, names[weekday]] as [string, string];
    }),
  ];
  const chips: QuickWhenChip[] = [];
  for (const [key, name] of candidates) {
    // A weekday more than six days away is next week's.
    const label = /^[A-Z][a-z]{2}$/.test(name) && key > addDaysToKey(today, 6) ? `Next ${name}` : name;
    const startsAt = wallTimeToIso(key, hour, minute, timeZone);
    if (new Date(startsAt).getTime() <= now.getTime()) continue;
    if (chips.some((c) => c.startsAt === startsAt)) continue;
    chips.push({ label: `${label} ${clock}`, startsAt });
  }
  return chips.sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 4);
}

function formatClock(hour: number, minute: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
}

/** The usual start hour and length (minutes) for a kind of event. */
export function usualTiming(eventType: string): { hour: number; minutes: number } {
  if (["mixer", "date_party", "formal"].includes(eventType)) return { hour: 21, minutes: 180 };
  if (eventType === "tailgate") return { hour: 11, minutes: 240 };
  if (["philanthropy", "service", "volunteer", "fundraiser"].includes(eventType)) return { hour: 12, minutes: 180 };
  if (["chapter_meeting", "team_meeting", "standards", "new_member_education"].includes(eventType)) return { hour: 19, minutes: 60 };
  return { hour: 19, minutes: 120 };
}

/** The end that fills itself in: the start plus the usual length. */
export function quickEnd(startsAt: string, eventType: string): string {
  return new Date(new Date(startsAt).getTime() + usualTiming(eventType).minutes * 60_000).toISOString();
}

/** "Fri, Jan 15, 9 PM" in the chapter's zone. */
export function formatQuickWhen(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    .format(new Date(iso)).replace(":00", "");
}
