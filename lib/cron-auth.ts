import { timingSafeEqual } from "node:crypto";

/**
 * Cron routes are public in middleware, so this check is their only guard.
 * Fails closed: with no CRON_SECRET configured, nothing is authorized.
 * Vercel Cron sends `Authorization: Bearer <CRON_SECRET>` automatically.
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
