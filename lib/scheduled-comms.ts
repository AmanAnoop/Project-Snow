import type { SupabaseClient } from "@supabase/supabase-js";
import {
  parseMessageAudience,
  resolveAudienceMembers,
  sendOneEmail,
  textToHtml,
  type MessageAudience,
} from "@/lib/email";
import { isResendConfigured, isTwilioConfigured } from "@/lib/integrations";
import { plainTextError, wasSkipped } from "@/lib/notifications";
import { normalizePhone } from "@/lib/phone";
import { isOrgInQuietHours, sendSms } from "@/lib/twilio";
import { getOrgSmsDisplayName } from "@/lib/sms-branding";

/**
 * Chapter emails and texts go out through the scheduled-message job, never
 * inside the request that asked for them, so a send to 148 people cannot time
 * out halfway.
 *
 *   1. queueChapterMessage()      writes a scheduled_messages row as the
 *                                 officer. The database decides whether it
 *                                 needs a second officer's approval.
 *   2. processDueScheduledMessages()  (every 15 minutes, and once right after
 *                                 queueing) takes a due message, writes one
 *                                 delivery row per person, then sends in
 *                                 batches until its time is up. The next run
 *                                 carries on where it stopped.
 *
 * Each delivery row is claimed before it is sent, so two runs never send the
 * same text twice. A row left "sending" by a run that died is marked failed,
 * not resent: a late or missing text is better than a double one.
 */

export interface ScheduledMessageRow {
  id: string;
  org_id: string;
  channel: string;
  title: string | null;
  body: string;
  audience: string[] | string;
  created_by: string;
  scheduled_for: string;
  status?: string;
  is_emergency?: boolean;
}

export interface ProcessScheduledResult {
  processed: number;
  skipped: number;
  errors: string[];
}

export interface ProcessOptions {
  respectQuietHours?: boolean;
  /** Only this organization's messages. */
  orgId?: string;
  /** Only this message. */
  onlyId?: string;
  /** Stop starting new batches after this long (default 10 seconds). */
  timeBudgetMs?: number;
  batchSize?: number;
  deps?: SendDeps;
}

export interface SendDeps {
  textConfigured?: () => boolean;
  emailConfigured?: () => boolean;
  inQuietHours?: (orgId: string) => Promise<boolean>;
  sendText?: (to: string, body: string, opts: { orgId: string; orgName?: string; deliveryId?: string }) => Promise<{ sid: string; status: string; error?: string }>;
  sendEmail?: (to: string, subject: string, html: string) => Promise<{ ok: boolean; error?: string }>;
  now?: () => number;
}

/**
 * Kept short so a run ends well inside the platform's time limit for the
 * scheduled job, whatever it is set to; the next run carries on.
 */
const DEFAULT_BUDGET_MS = 10_000;
/** Texts or emails sent at the same time within a batch. */
const SEND_CONCURRENCY = 5;
const DEFAULT_BATCH = 25;
/** A row still "sending" after this long belongs to a run that stopped. */
const STALE_SENDING_MS = 15 * 60_000;

// The first sentence is matched by the scheduled job (app/api/cron/process-scheduled), so keep it as it is.
const NOT_SET_UP = {
  sms: "Texting is not set up yet, so the text is waiting. Ask the TouseOS team to turn it on.",
  email: "Email is not set up yet, so the email is waiting. Ask the TouseOS team to turn it on.",
};

function audienceKey(audience: string[] | string): MessageAudience {
  return parseMessageAudience(Array.isArray(audience) ? (audience[0] ?? "active") : audience);
}

export interface QueueChapterMessageInput {
  orgId: string;
  channel: "sms" | "email";
  title?: string | null;
  body: string;
  audience: MessageAudience;
  scheduledFor?: string;
  emergency?: boolean;
  recipientCount?: number;
}

export type QueueChapterMessageResult =
  | { ok: true; id: string; status: "scheduled" | "pending_approval" }
  | { ok: false; error: string };

/**
 * Queues a chapter email or text as the signed-in officer (user client), so
 * the database's rules apply: permission to send, and a second officer's
 * approval for a text to the whole chapter unless it is an emergency.
 */
export async function queueChapterMessage(
  supabase: SupabaseClient,
  input: QueueChapterMessageInput,
): Promise<QueueChapterMessageResult> {
  const { data, error } = await supabase
    .from("scheduled_messages")
    .insert({
      org_id: input.orgId,
      channel: input.channel,
      title: input.title ?? null,
      body: input.body,
      audience: [input.audience],
      scheduled_for: input.scheduledFor ?? new Date().toISOString(),
      is_emergency: Boolean(input.emergency),
      recipient_count: input.recipientCount ?? null,
    })
    .select("id, status")
    .single();
  if (error || !data) {
    const permission = error?.code === "42501";
    return {
      ok: false,
      error: permission
        ? "You don't have permission to send chapter texts or emails."
        : "The message could not be saved. Try again.",
    };
  }
  return { ok: true, id: String(data.id), status: data.status === "pending_approval" ? "pending_approval" : "scheduled" };
}

interface DeliveryRow {
  id: string;
  user_id: string | null;
  member_id: string | null;
  recipient_name: string | null;
  channel: string;
  address: string | null;
}

function resolveDeps(deps?: SendDeps): Required<SendDeps> {
  return {
    textConfigured: deps?.textConfigured ?? isTwilioConfigured,
    emailConfigured: deps?.emailConfigured ?? isResendConfigured,
    inQuietHours: deps?.inQuietHours ?? ((orgId) => isOrgInQuietHours(orgId)),
    sendText: deps?.sendText ?? ((to, body, opts) => sendSms(to, body, { ...opts, trackDelivery: true })),
    sendEmail: deps?.sendEmail ?? sendOneEmail,
    now: deps?.now ?? Date.now,
  };
}

/**
 * Writes one delivery row per person for a claimed message. People who
 * turned the channel off in their settings, or have no number or address on
 * file, get a "skipped" row (when they can be named) so officers see why.
 */
async function snapshotRecipients(service: SupabaseClient, msg: ScheduledMessageRow): Promise<number> {
  const channel = msg.channel as "sms" | "email";
  const members = await resolveAudienceMembers(service, msg.org_id, audienceKey(msg.audience));

  const userIds = members.map((m) => m.user_id).filter((id): id is string => Boolean(id));
  const settings = new Map<string, { sms: boolean; email: boolean }>();
  if (userIds.length > 0) {
    const { data } = await service
      .from("profiles")
      .select("id, notification_sms, notification_email")
      .in("id", userIds);
    for (const p of (data ?? []) as Array<{ id: string; notification_sms: boolean | null; notification_email: boolean | null }>) {
      settings.set(p.id, { sms: p.notification_sms !== false, email: p.notification_email !== false });
    }
  }

  const seen = new Set<string>();
  const rows: Array<Record<string, unknown>> = [];
  let sendable = 0;
  for (const m of members) {
    const address = channel === "sms" ? normalizePhone(m.phone) : (m.email?.toLowerCase() ?? null);
    const turnedOff = m.user_id
      ? !(channel === "sms" ? (settings.get(m.user_id)?.sms ?? true) : (settings.get(m.user_id)?.email ?? true))
      : false;
    // An emergency text reaches people who turned texts off (never those who replied STOP).
    const skipForSetting = turnedOff && !(channel === "sms" && msg.is_emergency);

    if (address) {
      if (seen.has(address)) continue; // two roster rows with one number: one text
      seen.add(address);
    } else if (!m.user_id) {
      continue; // nothing to record against
    }

    let status = "queued";
    let reason: string | null = null;
    if (!address) {
      status = "skipped";
      reason = channel === "sms" ? "No valid phone number on the roster." : "No email address on the roster.";
    } else if (skipForSetting) {
      status = "skipped";
      reason = channel === "sms" ? "Turned off texts in their settings." : "Turned off emails in their settings.";
    } else {
      sendable += 1;
    }

    rows.push({
      org_id: msg.org_id,
      dedupe_key: `scheduled:${msg.id}`,
      scheduled_message_id: msg.id,
      user_id: m.user_id,
      member_id: m.member_id,
      recipient_name: m.full_name,
      channel,
      address,
      status,
      error_message: reason,
    });
  }

  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await service
      .from("message_deliveries")
      .upsert(rows.slice(i, i + 500), { onConflict: "dedupe_key,channel,recipient_key", ignoreDuplicates: true });
    if (error) throw new Error(`could not record recipients (${error.message})`);
  }

  const { error: readyError } = await service
    .from("scheduled_messages")
    .update({ recipient_count: sendable, recipients_ready_at: new Date().toISOString() })
    .eq("id", msg.id);
  if (readyError) throw new Error(`could not mark the recipient list as ready (${readyError.message})`);
  return sendable;
}

async function sendBatch(
  service: SupabaseClient,
  msg: ScheduledMessageRow,
  batch: DeliveryRow[],
  deps: Required<SendDeps>,
  orgName: string | undefined,
): Promise<{ stop: boolean }> {
  const html = textToHtml(msg.body);
  let stop = false;
  const sendOne = async (d: DeliveryRow) => {
    let update: Record<string, unknown>;
    if (msg.channel === "sms") {
      const r = await deps.sendText(String(d.address), msg.body, { orgId: msg.org_id, orgName, deliveryId: d.id });
      // Nothing was sent, and it isn't this person's fault: back in line for the next run.
      if (r.status === "try_again") stop = true;
      update = r.status === "try_again" ? { status: "queued", error_message: null } : r.sid
        ? { status: "sent", provider_id: r.sid, error_message: null }
        : { status: wasSkipped(r.status) ? "skipped" : "failed", error_message: plainTextError(r.status, r.error) };
    } else {
      const r = await deps.sendEmail(String(d.address), msg.title ?? "Chapter update", html);
      update = r.ok ? { status: "sent", error_message: null } : { status: "failed", error_message: r.error ?? "The email could not be sent." };
    }
    await service
      .from("message_deliveries")
      .update({ ...update, updated_at: new Date().toISOString() })
      .eq("id", d.id);
  };
  for (let i = 0; i < batch.length; i += SEND_CONCURRENCY) {
    // The rest of this batch wasn't tried. It goes back in line as it is.
    if (stop) {
      await service.from("message_deliveries").update({ status: "queued", updated_at: new Date().toISOString() }).in("id", batch.slice(i).map((d) => d.id));
      break;
    }
    await Promise.all(batch.slice(i, i + SEND_CONCURRENCY).map(sendOne));
  }
  return { stop };
}

/** Sends batches for one message until done or out of time. True when finished. */
async function workThrough(
  service: SupabaseClient,
  msg: ScheduledMessageRow,
  deps: Required<SendDeps>,
  options: ProcessOptions,
  deadline: number,
): Promise<boolean> {
  const orgName = msg.channel === "sms" ? await getOrgSmsDisplayName(service, msg.org_id) : undefined;
  const batchSize = Math.max(1, Math.min(options.batchSize ?? DEFAULT_BATCH, 200));

  while (deps.now() < deadline) {
    if (msg.channel === "sms" && options.respectQuietHours && !msg.is_emergency && (await deps.inQuietHours(msg.org_id))) {
      return false; // the rest goes out after quiet hours
    }
    const { data, error } = await service.rpc("claim_message_deliveries", {
      p_scheduled_message_id: msg.id,
      p_limit: batchSize,
    });
    if (error) throw new Error(`could not take the next batch (${error.message})`);
    const batch = (data ?? []) as DeliveryRow[];
    if (batch.length === 0) break;
    const { stop } = await sendBatch(service, msg, batch, deps, orgName);
    if (stop) return false; // the next run tries again
  }

  // A row a dead run left "sending" may or may not have gone. Mark it failed
  // with that reason; never send it again.
  await service
    .from("message_deliveries")
    .update({ status: "failed", error_message: "We could not confirm this went out.", updated_at: new Date().toISOString() })
    .eq("scheduled_message_id", msg.id)
    .eq("status", "sending")
    .lt("updated_at", new Date(Date.now() - STALE_SENDING_MS).toISOString());

  const { count } = await service
    .from("message_deliveries")
    .select("id", { count: "exact", head: true })
    .eq("scheduled_message_id", msg.id)
    .in("status", ["queued", "sending"]);
  return (count ?? 0) === 0;
}

async function deliveryCounts(service: SupabaseClient, id: string) {
  const { data } = await service.from("message_deliveries").select("status").eq("scheduled_message_id", id);
  const counts: Record<string, number> = {};
  for (const r of (data ?? []) as Array<{ status: string }>) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return counts;
}

/** Send due scheduled_messages (announcement, email, sms). Pass the service client. */
export async function processDueScheduledMessages(
  supabase: SupabaseClient,
  options: ProcessOptions = {},
): Promise<ProcessScheduledResult> {
  const deps = resolveDeps(options.deps);
  const deadline = deps.now() + (options.timeBudgetMs ?? DEFAULT_BUDGET_MS);
  const now = new Date().toISOString();

  let dueQuery = supabase
    .from("scheduled_messages")
    .select("*")
    .eq("status", "scheduled")
    .lte("scheduled_for", now)
    .order("scheduled_for", { ascending: true })
    .limit(50);
  if (options.orgId) dueQuery = dueQuery.eq("org_id", options.orgId);
  if (options.onlyId) dueQuery = dueQuery.eq("id", options.onlyId);
  const { data: due } = await dueQuery;

  let processed = 0;
  let skipped = 0;
  const errors: string[] = [];

  // 1. Take due messages and write their recipient lists.
  for (const msg of (due ?? []) as ScheduledMessageRow[]) {
    if (deps.now() >= deadline) break;

    if (msg.channel === "sms" || msg.channel === "email") {
      const configured = msg.channel === "sms" ? deps.textConfigured() : deps.emailConfigured();
      if (!configured) {
        errors.push(`Message ${msg.id}: ${NOT_SET_UP[msg.channel]}`);
        skipped++;
        continue;
      }
      if (msg.channel === "sms" && options.respectQuietHours && !msg.is_emergency && (await deps.inQuietHours(msg.org_id))) {
        skipped++;
        continue;
      }
    }

    // Take the message. If another run got there first, leave it alone.
    const { data: claimed, error: claimError } = await supabase.rpc("claim_scheduled_message", { p_id: msg.id });
    if (claimError) {
      errors.push(`Message ${msg.id}: could not claim (${claimError.message})`);
      skipped++;
      continue;
    }
    if (claimed !== true) {
      skipped++;
      continue;
    }
    await supabase.from("scheduled_messages").update({ claimed_at: new Date().toISOString() }).eq("id", msg.id);

    try {
      if (msg.channel === "announcement") {
        const { error } = await supabase.from("announcements").insert({
          org_id: msg.org_id,
          author_id: msg.created_by,
          title: msg.title ?? "Scheduled announcement",
          body: msg.body,
          audience: Array.isArray(msg.audience) ? msg.audience : [audienceKey(msg.audience)],
        });
        if (error) throw new Error(error.message);
        await supabase
          .from("scheduled_messages")
          .update({ status: "sent", sent_at: now, finished_at: now })
          .eq("id", msg.id);
        processed++;
      } else if (msg.channel === "sms" || msg.channel === "email") {
        const count = await snapshotRecipients(supabase, msg);
        if (count === 0) throw new Error(msg.channel === "sms" ? "nobody in this group has a phone number that can get texts" : "nobody in this group has an email address");
      } else {
        throw new Error(`Unknown channel: ${msg.channel}`);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unknown error";
      errors.push(`Message ${msg.id}: ${message}`);
      skipped++;
      await supabase.from("scheduled_messages").update({ status: "failed", finished_at: now }).eq("id", msg.id);
    }
  }

  // 1b. A run that died while writing a recipient list left the message
  // "sending" with no list. Write it again (rows already written are kept,
  // never doubled) once that run is clearly gone.
  let stuck = supabase
    .from("scheduled_messages")
    .select("*")
    .eq("status", "sending")
    .in("channel", ["sms", "email"])
    .is("recipients_ready_at", null)
    .lt("claimed_at", new Date(Date.now() - STALE_SENDING_MS).toISOString())
    .limit(20);
  if (options.orgId) stuck = stuck.eq("org_id", options.orgId);
  if (options.onlyId) stuck = stuck.eq("id", options.onlyId);
  const { data: stuckRows } = await stuck;
  for (const msg of (stuckRows ?? []) as ScheduledMessageRow[]) {
    if (deps.now() >= deadline) break;
    try {
      await snapshotRecipients(supabase, msg);
    } catch (e) {
      errors.push(`Message ${msg.id}: ${e instanceof Error ? e.message : "Unknown error"}`);
    }
  }

  // 2. Work through every email or text that is part-way out.
  let inProgress = supabase
    .from("scheduled_messages")
    .select("*")
    .eq("status", "sending")
    .in("channel", ["sms", "email"])
    // Another run may still be writing the recipient list.
    .not("recipients_ready_at", "is", null)
    .order("scheduled_for", { ascending: true })
    .limit(50);
  if (options.orgId) inProgress = inProgress.eq("org_id", options.orgId);
  if (options.onlyId) inProgress = inProgress.eq("id", options.onlyId);
  const { data: sending } = await inProgress;

  for (const msg of (sending ?? []) as ScheduledMessageRow[]) {
    if (deps.now() >= deadline) break;
    const configured = msg.channel === "sms" ? deps.textConfigured() : deps.emailConfigured();
    if (!configured) {
      errors.push(`Message ${msg.id}: ${NOT_SET_UP[msg.channel as "sms" | "email"]}`);
      skipped++;
      continue;
    }
    try {
      const done = await workThrough(supabase, msg, deps, options, deadline);
      if (!done) continue;
      const counts = await deliveryCounts(supabase, msg.id);
      const finishedAt = new Date().toISOString();
      await supabase
        .from("scheduled_messages")
        .update({ status: (counts.sent ?? 0) + (counts.delivered ?? 0) > 0 ? "sent" : "failed", sent_at: finishedAt, finished_at: finishedAt })
        .eq("id", msg.id)
        .eq("status", "sending");
      await supabase.from("audit_logs").insert({
        org_id: msg.org_id,
        actor_id: msg.created_by,
        action: msg.channel === "sms" ? "scheduled_sms_sent" : "scheduled_email_sent",
        resource_type: "comms",
        resource_id: msg.id,
        metadata: { scheduled_message_id: msg.id, counts, emergency: Boolean(msg.is_emergency) },
      });
      processed++;
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unknown error";
      errors.push(`Message ${msg.id}: ${message}`);
      skipped++;
    }
  }

  return { processed, skipped, errors };
}

export interface AudiencePreview {
  /** Members in the audience. */
  total: number;
  /** Will get it now: a working number or address, channel not turned off, not opted out. */
  willReceive: number;
  noContact: number;
  turnedOff: number;
  optedOut: number;
  /** A text to the whole chapter waits for a second officer. */
  needsApproval: boolean;
}

/**
 * The exact count shown before sending. It uses the same rules as the job
 * (snapshotRecipients), so the number an officer confirms is the number sent,
 * unless the roster changes in between.
 */
export async function previewAudience(
  service: SupabaseClient,
  orgId: string,
  audience: MessageAudience,
  channel: "sms" | "email",
  options: { emergency?: boolean } = {},
): Promise<AudiencePreview> {
  const members = await resolveAudienceMembers(service, orgId, audience);
  const userIds = members.map((m) => m.user_id).filter((id): id is string => Boolean(id));
  const off = new Set<string>();
  if (userIds.length > 0) {
    const { data } = await service
      .from("profiles")
      .select("id, notification_sms, notification_email")
      .in("id", userIds);
    for (const p of (data ?? []) as Array<{ id: string; notification_sms: boolean | null; notification_email: boolean | null }>) {
      if ((channel === "sms" ? p.notification_sms : p.notification_email) === false) off.add(p.id);
    }
  }

  const addresses = new Map<string, string | null>();
  for (const m of members) {
    addresses.set(m.member_id, channel === "sms" ? normalizePhone(m.phone) : (m.email?.toLowerCase() ?? null));
  }

  const optedOutPhones = new Set<string>();
  if (channel === "sms") {
    const phones = [...new Set([...addresses.values()].filter((a): a is string => Boolean(a)))];
    for (let i = 0; i < phones.length; i += 200) {
      const { data } = await service.from("sms_opt_outs").select("phone").in("phone", phones.slice(i, i + 200));
      for (const r of (data ?? []) as Array<{ phone: string }>) optedOutPhones.add(r.phone);
    }
  }

  const seen = new Set<string>();
  const result: AudiencePreview = {
    total: members.length, willReceive: 0, noContact: 0, turnedOff: 0, optedOut: 0,
    needsApproval: channel === "sms" && !options.emergency && (audience === "all" || audience === "active"),
  };
  for (const m of members) {
    const address = addresses.get(m.member_id) ?? null;
    if (!address) { result.noContact++; continue; }
    if (seen.has(address)) continue;
    seen.add(address);
    const turnedOff = m.user_id ? off.has(m.user_id) : false;
    if (turnedOff && !(channel === "sms" && options.emergency)) { result.turnedOff++; continue; }
    if (optedOutPhones.has(address)) { result.optedOut++; continue; }
    result.willReceive++;
  }
  return result;
}
