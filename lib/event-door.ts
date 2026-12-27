/**
 * What the door shows after a scan or a tap. Green needs the server to say the
 * check-in is saved: a lost connection, an error page or an empty answer is
 * never shown as checked in.
 */

export type DoorAnswer =
  | { state: "in"; name: string | null; photoUrl: string | null; points: number; at: string | null; row: unknown }
  | { state: "already"; name: string | null; photoUrl: string | null; at: string | null }
  | { state: "undone"; changed: boolean }
  /** Saved: they left, or were turned away. */
  | { state: "done" }
  | { state: "refused"; message: string }
  /** Not a no: a person at the door decides (party door). */
  | { state: "hold"; name: string | null; title: string; message: string }
  /** No answer came back, so it may or may not have been saved. */
  | { state: "unknown" };

const NOT_SAVED = "The check-in didn't save. Try again.";

/** Reads an answer from either door route (a ticket scan, or the list). */
export function readDoorAnswer(ok: boolean, body: unknown, failure = NOT_SAVED): DoorAnswer {
  const data = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  if (!ok || data.success === false) {
    return { state: "refused", message: text(data.message) ?? text(data.error) ?? failure };
  }
  const name = text(data.memberName) ?? text(data.name);
  const photoUrl = text(data.memberPhotoUrl);
  const at = text(data.checkedInAt);
  if (data.result === "already" || (data.success === true && data.alreadyCheckedIn === true)) {
    return { state: "already", name, photoUrl, at };
  }
  if (data.result === "checked_in" || data.success === true) {
    return { state: "in", name, photoUrl, at, points: Number(data.pointsAwarded) || 0, row: data.row ?? null };
  }
  if (data.result === "undone" || data.result === "not_checked_in") {
    return { state: "undone", changed: data.result === "undone" };
  }
  return { state: "refused", message: failure };
}

/** How long the door waits for an answer before saying it isn't confirmed. */
export const DOOR_TIMEOUT_MS = 10_000;

export async function askDoor(url: string, body: unknown, failure?: string): Promise<DoorAnswer> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), DOOR_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: stop.signal,
    });
    return readDoorAnswer(res.ok, await res.json().catch(() => null), failure);
  } catch {
    return { state: "unknown" };
  } finally {
    clearTimeout(timer);
  }
}

/** A member's rotating ticket, as opposed to a plain code on the list. */
export function isTicketCode(code: string): boolean {
  return code.includes(".") && code.length > 20;
}

/**
 * Who a code belongs to. A rotating ticket changes every two seconds, so the
 * same phone held up a moment longer is recognised by its person and event.
 */
export function codeOwner(code: string): string {
  if (!isTicketCode(code)) return code;
  try {
    const base64 = code.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    const parts = atob(base64).split(":");
    return parts.length >= 3 ? parts.slice(0, 2).join(":") : code;
  } catch {
    return code;
  }
}

/** Why the camera didn't open, in words that say what to do. */
export function cameraProblem(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "The camera is blocked. Allow it for this site in your browser settings, then try again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device.";
  if (name === "NotReadableError") return "Another app is using the camera. Close it, then try again.";
  return "The camera didn't open.";
}
