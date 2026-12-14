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
