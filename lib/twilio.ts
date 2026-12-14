import { isWithinQuietHours as isWithinQuietHoursIn } from "@/lib/quiet-hours";
import "server-only";

import twilio from "twilio";
import { isTwilioConfigured } from "@/lib/integrations";
import { formatChapterSms } from "@/lib/sms-branding";
import { getPlatformSecretSync, ensurePlatformSecretsLoaded } from "@/lib/platform-secrets";
import { createServiceClient } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/phone";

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
  opts?: { orgName?: string; orgId?: string },
): Promise<SendSmsResult> {
  await ensurePlatformSecretsLoaded();
  const client = getTwilioClient();
  if (!client) {
    return {
      sid: "",
      status: "failed",
      error: "Twilio is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_MESSAGING_SERVICE_SID (or TWILIO_PHONE_NUMBER).",
    };
  }

  // Every text the platform sends goes through here, so this is the one
  // place the opt-out list is enforced.
  const phone = normalizePhone(to);
  if (!phone) return { sid: "", status: "failed", error: "Invalid phone number" };
  if (await isSmsOptedOut(phone)) {
    return { sid: "", status: "opted_out", error: "This number has opted out of texts" };
  }

  if (opts?.orgId && !(await reserveSmsQuota(opts.orgId))) {
    return { sid: "", status: "limit_reached", error: "This organization has reached its daily text limit" };
  }

  const brandedBody = formatChapterSms(body, opts?.orgName);

  try {
    const msg = await client.messages.create({ ...messageFrom(), to: phone, body: brandedBody });
    return { sid: msg.sid, status: msg.status };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return { sid: "", status: "failed", error: message };
  }
}

export async function sendMassSms(
  recipients: Array<{ phone: string; name: string }>,
  body: string,
  templateVars?: Record<string, string>,
  opts?: { orgName?: string; orgId?: string },
): Promise<SendSmsResult[]> {
  if (!isTwilioConfigured()) {
    return recipients.map(() => ({
      sid: "",
      status: "failed",
      error: "Twilio is not configured",
    }));
  }

  const results: SendSmsResult[] = [];

  for (const recipient of recipients) {
    let personalizedBody = body;
    if (templateVars) {
      Object.entries(templateVars).forEach(([key, val]) => {
        personalizedBody = personalizedBody.replace(
          new RegExp(`{{${key}}}`, "g"),
          val,
        );
      });
    }
    personalizedBody = personalizedBody.replace("{{name}}", recipient.name);

    const result = await sendSms(recipient.phone, personalizedBody, opts);
    results.push(result);

    await new Promise((r) => setTimeout(r, 10));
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
