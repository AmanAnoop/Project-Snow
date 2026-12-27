import "server-only";

import { createHmac } from "node:crypto";
import { publicAppUrl } from "@/lib/supabase/public-config";

/**
 * A guest's pass. The link's secret is worked out from the guest and the
 * server's key, so it is never stored and the host can show it again. The
 * database holds only a keyed hash (migration 366). Changing the key ends
 * every pass; opening the guest's pass again makes the new one.
 */
function keyed(purpose: string, value: string): Buffer {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw new Error("Guest passes need the server's key");
  return createHmac("sha256", key).update(`party-door:${purpose}:${value}`).digest();
}

/** 43 characters. */
export const passToken = (guestId: string): string => keyed("pass", guestId).toString("base64url");

/** What the database compares. Never log the token itself. */
export const hashPass = (token: string): string => keyed("hash", token).toString("hex");

/** The one link a host shares for an event. */
export const inviteToken = (eventId: string, hostUserId: string): string => keyed("invite", `${eventId}:${hostUserId}`).toString("base64url");
export const inviteUrl = (eventId: string, hostUserId: string): string => publicAppUrl(`/g/join/${inviteToken(eventId, hostUserId)}`);

export const passUrl = (guestId: string): string => publicAppUrl(`/g/${passToken(guestId)}`);
