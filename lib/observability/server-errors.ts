import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { getPlatformAdminEmails } from "@/lib/platform-admin";
import { dispatchPushForNotification } from "@/lib/push-notifications";

/**
 * Tells the platform's staff when something breaks on the server: in the app,
 * and by push where they have it on (migration 356). One fault is one notice,
 * however often it happens. No outside service sees it.
 *
 * Nothing personal is kept: only a fixed name for where it happened, the kind
 * of error, and our own words for that kind. Never the error's own message.
 */
export interface CleanError { fingerprint: string; place: string; kind: string; detail: string | null }

/**
 * What an error is, in our own words. An error's own message is never read: it
 * can hold a name, a phone number or an amount in any form, quoted or not.
 */
const MEANING: Record<string, string> = {
  TypeError: "The code used something that wasn't there", ReferenceError: "The code used a name that doesn't exist", RangeError: "A number or a size was out of range",
  SyntaxError: "Something couldn't be read as data", URIError: "An address couldn't be read", AggregateError: "Several things failed together",
  AbortError: "Something took too long and was stopped", TimeoutError: "Something took too long and was stopped",
  "57014": "The database took too long", "53300": "The database had too many connections", "57P03": "The database was starting", "40001": "Two changes at once got in each other's way", "40P01": "Two changes at once blocked each other",
  "42P01": "A table is missing, so a migration may not have run", "42703": "A column is missing, so a migration may not have run", "42883": "A database function is missing, so a migration may not have run",
  PGRST202: "A database function is missing, so a migration may not have run", PGRST204: "A column is missing, so a migration may not have run", PGRST205: "A table is missing, so a migration may not have run",
  ECONNREFUSED: "Another service refused the connection", ECONNRESET: "The connection broke off", ENOTFOUND: "Another service couldn't be found", ETIMEDOUT: "Another service took too long",
};
const DATABASE_CODE = /^([0-9A-Z]{5}|PGRST\d{1,4})$/;

/**
 * The start of an address is always the names of our own folders.
 * What comes after can be someone's id, key or link, so it is left out:
 * "POST /api/trips/4f1c/roster" becomes "POST /api/trips/...".
 */
export function cleanPlace(place: string): string {
  const label = place.split(/[?#]/)[0].trim();
  const address = /^(?:([A-Z]{3,7}) )?(\/\S*)$/.exec(label);
  if (!address) return /^[\w.:-]+( [\w.:-]+){0,5}$/.test(label) ? label.slice(0, 200) : "Somewhere";
  const parts = address[2].split("/").filter(Boolean);
  // "/api/trips" for a route, "/join" for a page: a page's second part can be someone's own link.
  const ours = parts.slice(0, parts[0] === "api" ? 2 : 1);
  const kept = ours.every((part) => /^[a-z][a-z0-9-]{0,39}$/.test(part)) ? ours : [];
  return `${address[1] ? `${address[1]} ` : ""}/${[...kept, ...(parts.length > kept.length ? ["..."] : [])].join("/")}`;
}

/** `fixed` is for a label that is ours from start to end, such as a route's own pattern "/pay/[token]". */
export function cleanError(where: string, error: unknown, { fixed = false }: { fixed?: boolean } = {}): CleanError {
  const e = (error && typeof error === "object" ? error : {}) as { name?: unknown; code?: unknown };
  const known = [e.code, e.name].find((v): v is string => typeof v === "string" && Object.hasOwn(MEANING, v));
  const kind = known ?? (typeof e.code === "string" && DATABASE_CODE.test(e.code) ? e.code : "Error");
  const place = fixed ? where.slice(0, 200) : cleanPlace(where);
  return { fingerprint: createHash("sha256").update(`${place}\n${kind}`).digest("hex").slice(0, 32), place, kind, detail: MEANING[kind] ?? null };
}

const SAME_AGAIN_MS = 60_000;
const MOST_KINDS = 200;
/** On this server: when each kind was last sent, and how many came since. A fault in a loop reaches the database once a minute. */
const recent = new Map<string, { sentAt: number; waiting: number }>();
export function forgetRecentErrors() { recent.clear(); }

/** Only the live site tells staff. A preview or someone's own computer doesn't. */
function isLive(): boolean {
  return process.env.VERCEL_ENV ? process.env.VERCEL_ENV === "production" : process.env.NODE_ENV === "production";
}

/** Never throws and never reports itself: with the database down, the server log is all there is. */
export async function reportServerError(where: string, error: unknown, { fixed, now = Date.now() }: { fixed?: boolean; now?: number } = {}): Promise<void> {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!isLive() || !url || !key) return;
    const clean = cleanError(where, error, { fixed });
    const last = recent.get(clean.fingerprint);
    if (last && now - last.sentAt < SAME_AGAIN_MS) { last.waiting += 1; return; }
    if (!last && recent.size >= MOST_KINDS) {
      for (const [id, seen] of recent) if (now - seen.sentAt >= SAME_AGAIN_MS) recent.delete(id);
      if (recent.size >= MOST_KINDS) return;
    }
    recent.set(clean.fingerprint, { sentAt: now, waiting: 0 });

    const service = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error: failed } = await service
      .rpc("record_server_error", { p_fingerprint: clean.fingerprint, p_place: clean.place, p_kind: clean.kind, p_detail: clean.detail, p_times: 1 + (last?.waiting ?? 0), p_staff_emails: getPlatformAdminEmails() })
      .abortSignal(AbortSignal.timeout(3_000));
    if (failed) throw failed;
    for (const notice of (data ?? []) as Array<{ title: string; body: string; user_ids: string[] }>) {
      for (const userId of notice.user_ids) await dispatchPushForNotification(service, { userId, title: notice.title, body: notice.body, link: "/platform-admin", type: "scheduled_job" });
    }
  } catch (err) {
    console.error("[server-errors] not reported:", (err as { code?: string })?.code ?? (err as { name?: string })?.name ?? "failed");
  }
}
