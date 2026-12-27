import "server-only";

import { createHmac } from "node:crypto";

/**
 * Links, codes and phones' tokens. The database holds only a keyed hash of
 * each (migration 342). A link and a code are worked out again from the
 * server's key when an officer wants to show them, so they are never stored.
 * Changing the key ends every link and code of the night; new ones take a tap.
 */
function keyed(purpose: string, value: string): Buffer {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw new Error("Safe Rides links need the server's key");
  return createHmac("sha256", key).update(`safe-rides:${purpose}:${value}`).digest();
}

/** What the database compares. Never log the value itself. */
export const hashRideSecret = (value: string): string => keyed("hash", value).toString("hex");

/** The secret part of a link: 43 characters. */
export const tokenForLink = (linkId: string): string => keyed("link", linkId).toString("base64url");

/** No 0, 1, I or O, which look alike. */
const LETTERS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** An event's 6-character code. A new version makes a new one. */
export function codeForEvent(eventId: string, version: number): string {
  return Array.from(keyed("code", `${eventId}:${version}`).subarray(0, 6), (byte) => LETTERS[byte % 32]).join("");
}

/** A typed code, whatever its case, spaces or dashes. Null when it can't be one. */
export function readCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s-]/g, "");
  return code.length === 6 && [...code].every((c) => LETTERS.includes(c)) ? code : null;
}
