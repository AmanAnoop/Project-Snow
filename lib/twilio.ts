import { isWithinQuietHours as isWithinQuietHoursIn } from "@/lib/quiet-hours";
import "server-only";

import twilio from "twilio";
import { isTwilioConfigured } from "@/lib/integrations";
import { formatChapterSms } from "@/lib/sms-branding";
import { getPlatformSecretSync, ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { createServiceClient } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/phone";
import { publicAppUrl } from "@/lib/supabase/public-config";

let twilioClient: ReturnType<typeof twilio> | null = null;

function getTwilioClient(): ReturnType<typeof twilio> | null {
  if (!isTwilioConfigured()) return null;
  const sid = getPlatformSecretSync("TWILIO_ACCOUNT_SID");
  const token = getPlatformSecretSync("TWILIO_AUTH_TOKEN");
  if (!sid || !token) return null;
  if (!twilioClient) {
    twilioClient = twilio(sid, token);
  }
  return twilioClient;
}

function messageFrom(): { messagingServiceSid: string } | { from: string } {
  const messagingSid = getPlatformSecretSync("TWILIO_MESSAGING_SERVICE_SID");
  if (messagingSid) {
    return { messagingServiceSid: messagingSid };
  }
  const phone = getPlatformSecretSync("TWILIO_PHONE_NUMBER");
  return { from: phone! };
}

export interface SendSmsResult {
  sid: string;
  status: string;
  error?: string;
}

export async function sendSms(
  to: string,
  body: string,
  opts?: { orgName?: string; orgId?: string; trackDelivery?: boolean; deliveryId?: string },
): Promise<SendSmsResult> {
  await ensurePlatformSecretsLoaded();
  const client = getTwilioClient();
  if (!client) {
    return {
      sid: "",
      status: "failed",
      error: "Texting is not configured yet.",
    };
  }

  // Every text the platform sends goes through here, so this is the one
  // place the opt-out list is enforced.
  const phone = normalizePhone(to);
  if (!phone) return { sid: "", status: "failed", error: "Invalid phone number" };
  if (await isSmsOptedOut(phone)) {
    return { sid: "", status: "opted_out", error: "This number has opted out of texts" };
  }

  // And the one place a recruit's consent is checked, whoever sends the text.
  if (opts?.orgId) {
    const allowed = await mayTextRecruit(opts.orgId, phone);
    if (allowed === null) return { sid: "", status: "try_again", error: "We couldn't check whether this person agreed to texts. Nothing was sent. Try again in a few minutes." };
    if (!allowed) return { sid: "", status: "no_consent", error: "This recruit hasn't agreed to get texts." };
  }

  if (opts?.orgId && !(await reserveSmsQuota(opts.orgId))) {
    return { sid: "", status: "limit_reached", error: "This organization has reached its daily text limit" };
  }

  const brandedBody = formatChapterSms(body, opts?.orgName);

  try {
    const statusCallback = opts?.trackDelivery || opts?.deliveryId ? deliveryReportUrl(opts?.deliveryId) : null;
    const msg = await client.messages.create({
      ...messageFrom(),
      to: phone,
      body: brandedBody,
      ...(statusCallback ? { statusCallback } : {}),
    });
    return { sid: msg.sid, status: msg.status };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return { sid: "", status: "failed", error: message };
  }
}

/**
 * Where Twilio reports whether a text reached the phone. Twilio accepting a
 * text only means it was queued; delivery failures arrive later here.
 */
export function deliveryReportUrl(deliveryId?: string): string | null {
  try {
    // The delivery's own id rides along (Twilio signs the whole address), so
    // a report that arrives before we saved Twilio's id still finds its row.
    const id = deliveryId && /^[0-9a-f-]{36}$/i.test(deliveryId) ? `?d=${deliveryId}` : "";
    const url = publicAppUrl(`/api/twilio/status${id}`);
    return url.startsWith("https://") ? url : null; // Twilio cannot reach a local address
  } catch {
    return null;
  }
}

export async function sendMassSms(
  recipients: Array<{ phone: string; name: string }>,
  body: string,
  templateVars?: Record<string, string>,
  opts?: { orgName?: string; orgId?: string; trackDelivery?: boolean },
): Promise<SendSmsResult[]> {
  if (!isTwilioConfigured()) {
    return recipients.map(() => ({
      sid: "",
      status: "failed",
      error: "Twilio is not configured",
    }));
  }

  const personalize = (recipient: { phone: string; name: string }) => {
    let personalizedBody = body;
    if (templateVars) {
      Object.entries(templateVars).forEach(([key, val]) => {
        personalizedBody = personalizedBody.replace(new RegExp(`{{${key}}}`, "g"), val);
      });
    }
    return personalizedBody.replace("{{name}}", recipient.name);
  };

  // A few at a time, so a request texting a team does not run out of time.
  // Chapter-wide sends go through the scheduled-message job instead.
  const results: SendSmsResult[] = new Array(recipients.length);
  const CONCURRENCY = 5;
  for (let i = 0; i < recipients.length; i += CONCURRENCY) {
    const slice = recipients.slice(i, i + CONCURRENCY);
    const sent = await Promise.all(slice.map((r) => sendSms(r.phone, personalize(r), opts)));
    sent.forEach((r, j) => { results[i + j] = r; });
  }

  return results;
}

/** Texts one organization may send per day (SMS_DAILY_LIMIT_PER_ORG, default 1000). */
export function smsDailyLimit(): number {
  const n = Number(process.env.SMS_DAILY_LIMIT_PER_ORG);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1000;
}

/** Takes one text from today's allowance. False when the allowance is used up. */
async function reserveSmsQuota(orgId: string): Promise<boolean> {
  const service = await createServiceClient();
  const { data, error } = await service.rpc("reserve_sms_quota", { p_org_id: orgId, p_limit: smsDailyLimit() });
  // PGRST202: the function is not there yet (migration 072 not applied) — behave as before.
  if (error) return error.code === "PGRST202";
  return data === true;
}

/** False for a recruit of this chapter without recorded consent (migration 335). Null when it can't be checked: nothing is sent then. */
export async function mayTextRecruit(orgId: string, phone: string): Promise<boolean | null> {
  const service = await createServiceClient();
  const { data, error } = await service.rpc("may_text_recruit", { p_org_id: orgId, p_phone: phone });
  // Also when the function isn't there yet, during a release: nobody is texted on a guess.
  return error ? null : data === true;
}

/** True when this number replied STOP. Fails closed: if the list cannot be read, nothing is sent. */
export async function isSmsOptedOut(phone: string): Promise<boolean> {
  const normalized = normalizePhone(phone);
  if (!normalized) return true;
  const service = await createServiceClient();
  const { data, error } = await service.from("sms_opt_outs").select("phone").eq("phone", normalized).maybeSingle();
  // 42P01: the table is not there yet (migration 067 not applied) — behave as before.
  if (error) return error.code !== "42P01" && error.code !== "PGRST205";
  return Boolean(data);
}

export function isOptIn(body: string) {
  return /^(start|unstop|yes)$/i.test(body.trim());
}

export function isOptOut(body: string) {
  return /^(stop|stopall|unsubscribe|cancel|end|quit)$/i.test(body.trim());
}

export function isHelpRequest(body: string) {
  return /^(help|info)$/i.test(body.trim());
}

export { isWithinQuietHours } from "@/lib/quiet-hours";

/** Quiet hours in the chapter's own time zone (organizations.timezone). */
export async function isOrgInQuietHours(orgId: string, date = new Date()): Promise<boolean> {
  let timeZone: string | null = null;
  try {
    const service = await createServiceClient();
    const { data } = await service.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
    timeZone = (data?.timezone as string | null) ?? null;
  } catch {
    // fall through to the cautious both-coasts check
  }
  return isWithinQuietHoursIn(date, timeZone);
}

/** Plain reasons for Twilio delivery error codes. */
const TWILIO_ERROR_REASONS: Record<string, string> = {
  "21211": "The phone number on file is not valid.",
  "21610": "This person replied STOP and does not get texts.",
  "21614": "The number on file cannot get texts.",
  "30003": "The phone was off or out of service.",
  "30004": "The phone's carrier or owner blocked the text.",
  "30005": "The number on file does not exist.",
  "30006": "The number on file is a landline or cannot get texts.",
  "30007": "The phone's carrier filtered the text.",
  "30008": "The text could not be delivered.",
};

/** Plain reason for a failed text. */
export function deliveryFailureReason(code: string | null | undefined): string {
  return (code && TWILIO_ERROR_REASONS[code]) || "The text could not be delivered.";
}

/** Maps Twilio's status to ours; null when it says nothing new. */
export function mapTwilioStatus(status: string | null | undefined): "sent" | "delivered" | "failed" | null {
  switch ((status ?? "").toLowerCase()) {
    case "delivered":
    case "read":
      return "delivered";
    case "failed":
    case "undelivered":
    case "canceled":
      return "failed";
    case "sent":
      return "sent";
    default:
      return null; // accepted, queued, sending, scheduled
  }
}

