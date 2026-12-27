import { createHmac } from "node:crypto";
import { logError } from "@/lib/api/errors";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * Request limits. The count is kept in the database (`take_rate_limit`,
 * migration 321), so every server shares it:
 *
 *   const limited = await limitRequest(request, "donate-checkout", { limit: 10, windowMs: 60_000 });
 *   if (limited) return limited;
 *
 * `limitRequest` counts by address and `limitKey` by anything else, such as a
 * person or a chapter. A whole chapter can share one campus address, so leave
 * room for that when counting by address.
 *
 * Each server also counts in memory. That stops a burst without asking the
 * database, and stands in for it when it can't answer: a limit must never be
 * the reason someone can't sign in.
 */
export interface Limit { limit: number; windowMs: number }

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export function rateLimit(
  key: string,
  opts: Limit,
  now: number = Date.now(),
): { ok: boolean; retryAfterSeconds: number } {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
      if (buckets.size >= MAX_BUCKETS) buckets.clear();
    }
    buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
    return { ok: true, retryAfterSeconds: 0 };
  }
  bucket.count += 1;
  if (bucket.count > opts.limit) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  return { ok: true, retryAfterSeconds: 0 };
}

const DATABASE_WAIT_MS = 1_500;
const sharedKey = (key: string) => createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").update(key).digest("hex");

/** Counts in the database under a keyed hash, so the address or email itself is not stored. Null when it can't answer. */
async function takeShared(key: string, { limit, windowMs }: Limit): Promise<{ ok: boolean; retryAfterSeconds: number } | null> {
  try {
    const service = await createServiceClient();
    const { data, error } = await service
      .rpc("take_rate_limit", { p_key: sharedKey(key), p_limit: limit, p_seconds: Math.max(1, Math.ceil(windowMs / 1000)) })
      .abortSignal(AbortSignal.timeout(DATABASE_WAIT_MS))
      .single();
    if (error) throw error;
    const row = data as { allowed: boolean; retry_after: number };
    return { ok: row.allowed, retryAfterSeconds: row.retry_after };
  } catch (err) {
    logError("rate-limit", err);
    return null;
  }
}

function tooMany(retryAfterSeconds: number): Response {
  const minutes = Math.ceil(retryAfterSeconds / 60);
  return new Response(JSON.stringify({ error: `Too many requests. Try again in ${minutes <= 1 ? "a minute" : `${minutes} minutes`}.` }), {
    status: 429,
    headers: { "Content-Type": "application/json", "Retry-After": String(retryAfterSeconds) },
  });
}

/** Counts one request for `key` across every server. A 429 answer when it is over the limit, otherwise null. */
export async function limitKey(name: string, key: string, opts: Limit): Promise<Response | null> {
  const full = `${name}:${key}`;
  const here = rateLimit(full, opts);
  if (!here.ok) return tooMany(here.retryAfterSeconds);
  const shared = await takeShared(full, opts);
  return shared && !shared.ok ? tooMany(shared.retryAfterSeconds) : null;
}

/**
 * For limits that count only failures, such as wrong codes: refuses once
 * `limitKey` has used up the limit, and counts nothing itself. `readHits` asks
 * the database how many there are now. Without an answer, this server's own
 * count decides.
 */
export async function limitSpent(name: string, key: string, { limit }: Limit, readHits: (sharedKey: string) => Promise<number | null>): Promise<Response | null> {
  const full = `${name}:${key}`;
  const bucket = buckets.get(full);
  if (bucket && bucket.resetAt > Date.now() && bucket.count >= limit) return tooMany(Math.max(1, Math.ceil((bucket.resetAt - Date.now()) / 1000)));
  const hits = await readHits(sharedKey(full)).catch(() => null);
  return hits !== null && hits >= limit ? tooMany(60) : null;
}

/** The same, by the address the request comes from. */
export function limitRequest(request: Request, name: string, opts: Limit = { limit: 20, windowMs: 60_000 }): Promise<Response | null> {
  return limitKey(name, clientAddress(request), opts);
}

/** Counts on this server only. New code uses `limitRequest`. */
export function limitPublicRequest(request: Request, name: string, opts: Limit = { limit: 20, windowMs: 60_000 }): Response | null {
  const result = rateLimit(`${name}:${clientAddress(request)}`, opts);
  return result.ok ? null : tooMany(result.retryAfterSeconds);
}
