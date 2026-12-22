import { createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify, type JsonWebKey } from "node:crypto";
import twilio from "twilio";
import { getPlaidClient } from "@/lib/plaid";
import { getPlatformSecretSync } from "@/lib/platform-secrets";
import { getPublicAppOrigin } from "@/lib/supabase/public-config";

/**
 * Twilio signs each webhook with the account auth token (X-Twilio-Signature).
 * The signature covers the exact URL Twilio called, so both the URL the
 * request arrived on and the configured public URL are tried.
 */
export function isValidTwilioRequest(request: Request, params: Record<string, string>): boolean {
  const token = getPlatformSecretSync("TWILIO_AUTH_TOKEN");
  const signature = request.headers.get("x-twilio-signature");
  if (!token || !signature) return false;

  const url = new URL(request.url);
  const candidates = new Set<string>([request.url]);
  const publicOrigin = getPublicAppOrigin();
  if (publicOrigin) candidates.add(`${publicOrigin}${url.pathname}${url.search}`);
  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost) candidates.add(`https://${forwardedHost}${url.pathname}${url.search}`);

  for (const candidate of candidates) {
    if (twilio.validateRequest(token, signature, candidate, params)) return true;
  }
  return false;
}

const PLAID_MAX_AGE_SECONDS = 5 * 60;
const plaidKeyCache = new Map<string, JsonWebKey>();

function decodeSegment(segment: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
}

/**
 * Plaid sends a `Plaid-Verification` JWT (ES256). Its key is fetched from
 * Plaid by key id, and its payload carries the SHA-256 of the raw body.
 * https://plaid.com/docs/api/webhooks/webhook-verification/
 */
export async function isValidPlaidWebhook(rawBody: string, jwt: string | null): Promise<boolean> {
  try {
    if (!jwt) return false;
    const parts = jwt.split(".");
    if (parts.length !== 3) return false;

    const header = decodeSegment(parts[0]);
    if (header.alg !== "ES256" || typeof header.kid !== "string") return false;

    let jwk = plaidKeyCache.get(header.kid);
    if (!jwk) {
      const client = getPlaidClient();
      if (!client) return false;
      const res = await client.webhookVerificationKeyGet({ key_id: header.kid });
      const key = res.data.key;
      if (!key || key.expired_at) return false;
      jwk = { kty: key.kty, crv: key.crv, x: key.x, y: key.y };
      plaidKeyCache.set(header.kid, jwk);
    }

    const publicKey = createPublicKey({ key: jwk, format: "jwk" });
    const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
    const signature = Buffer.from(parts[2], "base64url");
    if (!cryptoVerify("sha256", signed, { key: publicKey, dsaEncoding: "ieee-p1363" }, signature)) {
      return false;
    }

    const payload = decodeSegment(parts[1]);
    const issuedAt = Number(payload.iat);
    if (!Number.isFinite(issuedAt) || Math.abs(Date.now() / 1000 - issuedAt) > PLAID_MAX_AGE_SECONDS) {
      return false;
    }

    const expected = Buffer.from(String(payload.request_body_sha256 ?? ""), "utf8");
    const actual = Buffer.from(createHash("sha256").update(rawBody).digest("hex"), "utf8");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}
