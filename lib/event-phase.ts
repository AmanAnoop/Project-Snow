/**
 * Where an event is in its life, for the event page:
 *  - "before": more than 6 hours to go,
 *  - "day_of": from 6 hours before it starts until 6 hours after it ends
 *    (an event with no end is assumed to last 4 hours),
 *  - "after": later than that (debrief time).
 */
export type EventPhase = "before" | "day_of" | "after";

const HOUR = 3_600_000;

export function eventPhase(startsAt: string, endsAt: string | null | undefined, now: Date = new Date()): EventPhase {
  const start = new Date(startsAt).getTime();
  const end = endsAt ? new Date(endsAt).getTime() : start + 4 * HOUR;
  const t = now.getTime();
  if (t < start - 6 * HOUR) return "before";
  if (t <= end + 6 * HOUR) return "day_of";
  return "after";
}

/** The debrief can be written once the event has started. */
export function canDebrief(startsAt: string, now: Date = new Date()): boolean {
  return now.getTime() >= new Date(startsAt).getTime();
}
