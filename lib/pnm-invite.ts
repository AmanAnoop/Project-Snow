import { randomBytes } from "crypto";
import { publicAppUrl } from "@/lib/supabase/public-config";

export type PnmRsvpStatus = "pending" | "going" | "maybe" | "declined";

export function generatePnmInviteToken(): string {
  return randomBytes(16).toString("hex");
}

/** Throws in production when the site's address is not set: no link beats one that opens nowhere. */
export function pnmInviteUrl(token: string, fallbackOrigin?: string): string {
  return publicAppUrl(`/pnm-event/${token}`, fallbackOrigin);
}
