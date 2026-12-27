import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { getPlatformAdminEmails } from "@/lib/platform-admin";
import { dispatchPushForNotification } from "@/lib/push-notifications";

/**
 * Tells the platform's staff when something breaks on the server: in the app,
 * and by push where they have it on (migration 356). One fault is one notice,
 * however often it happens. No outside service sees it.
 *
 * Nothing personal is kept: no names, contact details, message text, amounts,
 * ids or keys. Only where it happened and what kind of error it was.
 */
export interface CleanError { fingerprint: string; place: string; kind: string; detail: string | null }

/** Errors the language itself raises. Their words are about code, once values in quotes are out. Anyone else's words may name a person. */
const LANGUAGE_ERRORS = new Set(["TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "AggregateError"]);
const isWord = (part: string) => /^[a-z][a-z-]{0,29}$/i.test(part) || /^\[[^\]]+\]$/.test(part);

/** "POST /api/trips/4f1c…" becomes "POST /api/trips/[id]". A key in an address goes the same way. */
export function cleanPlace(place: string): string {
  return place.split(/[?#]/)[0].trim().split(/\s+/).map((word) => (word.includes("/") ? word.split("/").map((part) => (part === "" || isWord(part) ? part : "[id]")).join("/") : word.replace(/[^\w.:[\]-]/g, ""))).join(" ").slice(0, 200) || "Somewhere";
}

function cleanWords(message: string): string {
  return message.split("\n")[0]
    .replace(/(["'`“‘])[\s\S]*?(["'`”’]|$)/g, "…").replace(/\S+@\S+|https?:\/\/\S+/g, "…").replace(/=\s*\([^)]*\)?/g, "=…").replace(/[$€£]?\+?\d(?:[\d\s.,()-]*\d)?/g, "#")
    .replace(/\s+/g, " ").trim().slice(0, 200);
}

export function cleanError(where: string, error: unknown): CleanError {
  const e = (error && typeof error === "object" ? error : {}) as { name?: unknown; code?: unknown; message?: unknown };
  const code = typeof e.code === "string" && /^([0-9A-Z]{5}|PGRST\d{1,4}|E[A-Z]{3,20})$/.test(e.code) ? e.code : null;
  const name = typeof e.name === "string" && /^[A-Za-z]{1,40}$/.test(e.name) ? e.name : "Error";
  const kind = code ?? name;
  // P0001 is one of our own sentences, which can name someone. The rest of the database's words are about tables.
  const speaks = typeof e.message === "string" && ((code !== null && code !== "P0001") || LANGUAGE_ERRORS.has(name));
  const detail = speaks ? cleanWords(String(e.message)) || null : null;
  const place = cleanPlace(where);
  return { fingerprint: createHash("sha256").update(`${place}\n${kind}\n${detail ?? ""}`).digest("hex").slice(0, 32), place, kind, detail };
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
export async function reportServerError(where: string, error: unknown, now = Date.now()): Promise<void> {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!isLive() || !url || !key) return;
    const clean = cleanError(where, error);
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
