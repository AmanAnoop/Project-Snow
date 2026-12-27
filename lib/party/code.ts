const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The secret in a scanned pass: the whole link, or only its last part. Null when it isn't a pass. */
export function readPassCode(scanned: string): string | null {
  const text = scanned.trim();
  const last = /^https?:\/\/[^/]+\/g\/([^/?#]+)(?:[?#].*)?$/.exec(text)?.[1] ?? text;
  return TOKEN.test(last) ? last : null;
}

export type PassState = "ready" | "inside" | "left" | "turned_away" | "removed" | "over" | "cancelled";
export interface PassView {
  state: PassState;
  /** Whether Get me home is offered. */
  rides: boolean;
  guest?: string;
  host?: string | null;
  event?: string;
  startsAt?: string;
  endsAt?: string | null;
  place?: string | null;
  timeZone?: string | null;
}
