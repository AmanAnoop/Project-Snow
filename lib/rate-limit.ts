/**
 * Small in-memory rate limiter for public, unauthenticated endpoints.
 *
 * Counters live in the memory of one server instance, so on serverless this
 * slows a burst from one address rather than enforcing a hard global limit.
 * It needs no extra service; swap the store for a shared one when volume
 * justifies it.
 */
type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export function rateLimit(
  key: string,
  opts: { limit: number; windowMs: number },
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

/** Returns a 429 response when the caller is over the limit, otherwise null. */
export function limitPublicRequest(
  request: Request,
  name: string,
  opts: { limit: number; windowMs: number } = { limit: 20, windowMs: 60_000 },
): Response | null {
  const result = rateLimit(`${name}:${clientAddress(request)}`, opts);
  if (result.ok) return null;
  return new Response(JSON.stringify({ error: "Too many requests. Try again in a minute." }), {
    status: 429,
    headers: { "Content-Type": "application/json", "Retry-After": String(result.retryAfterSeconds) },
  });
}
