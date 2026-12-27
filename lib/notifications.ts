import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isNotificationTypeEnabled, parseNotificationPreferences } from "@/lib/notification-preferences";
import { isPushConfigured, sendPushToUser } from "@/lib/push-notifications";
import { can, type Permission, type RoleName } from "@/lib/permissions";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * One way to tell people something: `notify()`.
 *
 * You say who (people, everyone whose role grants a permission, the holders of
 * a seat, or every officer) and which channels are allowed. For each person
 * it then picks from what is switched on and what they chose:
 *
 *   in_app  always, when allowed
 *   push    when push is set up, they turned it on, and the kind is not muted
 *   email   when email is set up, they did not turn it off, and the kind is not muted
 *   sms     only when the caller asks for it (never by default), they did not
 *           turn texts off, the kind is not muted, it is not quiet hours, and
 *           the number has not replied STOP
 *
 * Push, email and text carry only the title and a link. The body stays inside
 * the app, so nothing private shows on a lock screen or in someone's inbox.
 *
 * Pass `dedupeKey` when the same alert could be raised twice (a job that runs
 * again, two officers pressing the same button): each person then gets it at
 * most once per channel. The database enforces this with a unique key.
 */

export type NotifyChannel = "in_app" | "push" | "email" | "sms";

export type NotifyAudience =
  | { userIds: string[] }
  | { permission: Permission }
  | { seat: string }
  | { officers: true };

export interface NotifyInput {
  orgId?: string | null;
  to: NotifyAudience | NotifyAudience[];
  /** Kind of alert, matched against each person's settings ("task_due", "general"). */
  type: string;
  title: string;
  /** Shown in the app only. */
  body?: string | null;
  /** A path inside the app ("/tasks"). Anything else is dropped. */
  link?: string | null;
  /** Channels that may be used. Default: in-app and push. Texts only when listed. */
  channels?: NotifyChannel[];
  dedupeKey?: string;
  excludeUserIds?: string[];
  /** Emergencies only: texts go out during quiet hours. */
  urgent?: boolean;
}

export interface NotifyResult {
  recipients: number;
  sent: Record<NotifyChannel, number>;
  /** Already had it (same dedupe key), or the channel did not apply. */
  skipped: number;
  failed: number;
  error?: string;
}

/** Senders, replaceable in tests. */
export interface NotifyDeps {
  service?: SupabaseClient;
  pushConfigured?: () => boolean;
  emailConfigured?: () => boolean;
  textConfigured?: () => boolean;
  sendPush?: (service: SupabaseClient, userId: string, payload: { title: string; body: string; url: string; type: string }) => Promise<{ sent: number; failed: number }>;
  sendEmail?: (to: string, subject: string, html: string) => Promise<{ ok: boolean; error?: string }>;
  sendText?: (to: string, body: string, opts: { orgId?: string; orgName?: string; deliveryId?: string }) => Promise<{ sid: string; status: string; error?: string }>;
  inQuietHours?: (orgId: string | null) => Promise<boolean>;
  appUrl?: (path: string) => string | null;
}

/**
 * Officer roles. Same list as `is_org_officer` in the database, so whoever the
 * database treats as an officer is told what officers are told. Holders of
 * custom seats (Positions screen) count as officers too.
 */
export const OFFICER_ROLES: readonly RoleName[] = [
  "owner", "president", "vice_president", "treasurer", "secretary",
  "social_chair", "recruitment_chair", "risk_manager",
  "philanthropy_chair", "alumni_chair", "nme_chair",
  "standards_chair", "pr_chair", "advisor",
  "captain", "co_captain", "coach", "travel_coordinator",
  "equipment_manager", "safety_officer",
];

const NOT_ACTIVE = new Set(["removed", "pending_invite"]);

function inAppLink(link: string | null | undefined): string | null {
  return link && link.startsWith("/") && !link.startsWith("//") && !link.startsWith("/\\") ? link : null;
}

interface MemberRow { user_id: string; role: string; status: string }

async function activeMembers(service: SupabaseClient, orgId: string): Promise<MemberRow[]> {
  const { data, error } = await service
    .from("org_members")
    .select("user_id, role, status")
    .eq("org_id", orgId);
  if (error) throw new Error(`Could not read the member list (${error.message})`);
  return ((data ?? []) as MemberRow[]).filter((m) => m.user_id && !NOT_ACTIVE.has(String(m.status)));
}

/** People holding a seat today (all custom seats, or one seat by key). */
export async function currentSeatHolders(service: SupabaseClient, orgId: string, positionKey?: string): Promise<string[]> {
  let positionIds: string[] | null = null;
  if (positionKey) {
    const { data } = await service.from("org_positions").select("id").eq("org_id", orgId).eq("key", positionKey);
    positionIds = (data ?? []).map((p: { id: string }) => p.id);
    if (positionIds.length === 0) return [];
  }
  let query = service
    .from("org_position_holders")
    .select("user_id, starts_on, ends_on")
    .eq("org_id", orgId)
    .not("user_id", "is", null);
  if (positionIds) query = query.in("position_id", positionIds);
  const { data, error } = await query;
  if (error) return []; // seats are optional; roles still apply
  const today = new Date().toISOString().slice(0, 10);
  return ((data ?? []) as Array<{ user_id: string; starts_on: string | null; ends_on: string | null }>)
    .filter((h) => (!h.starts_on || h.starts_on <= today) && (!h.ends_on || h.ends_on >= today))
    .map((h) => h.user_id);
}

/** Every officer: officer roles plus holders of custom seats. Active members only. */
export async function officerUserIds(service: SupabaseClient, orgId: string): Promise<string[]> {
  return resolveNotifyRecipients(service, orgId, { officers: true });
}

/** Everyone the audience names who is an active member (when an org is given). */
export async function resolveNotifyRecipients(
  service: SupabaseClient,
  orgId: string | null | undefined,
  to: NotifyAudience | NotifyAudience[],
): Promise<string[]> {
  const audiences = Array.isArray(to) ? to : [to];
  const ids = new Set<string>();
  let members: MemberRow[] | null = null;
  const loadMembers = async (): Promise<MemberRow[]> => {
    if (!orgId) return [];
    if (!members) members = await activeMembers(service, orgId);
    return members;
  };

  for (const a of audiences) {
    if ("userIds" in a) {
      for (const id of a.userIds) if (id) ids.add(id);
    } else if (!orgId) {
      continue; // permission, seat and officer audiences need an organization
    } else if ("permission" in a) {
      // Role plus current seats, from the shared permission system.
      const { data, error } = await service.rpc("org_permission_holders", { p_org_id: orgId, p_permission: a.permission });
      if (!error && Array.isArray(data)) {
        for (const id of data as unknown[]) if (id) ids.add(String(id));
      } else {
        // The shared function is missing (older database): fall back to roles.
        for (const m of await loadMembers()) if (can(m.role as RoleName, a.permission)) ids.add(m.user_id);
      }
    } else if ("seat" in a) {
      for (const id of await currentSeatHolders(service, orgId, a.seat)) ids.add(id);
      // Role-backed seats follow the member's role (migration 085).
      for (const m of await loadMembers()) if (m.role === a.seat) ids.add(m.user_id);
    } else if ("officers" in a) {
      for (const m of await loadMembers()) if (OFFICER_ROLES.includes(m.role as RoleName)) ids.add(m.user_id);
      for (const id of await currentSeatHolders(service, orgId)) ids.add(id);
    }
  }

  if (!orgId) return [...ids];
  const activeIds = new Set((await loadMembers()).map((m) => m.user_id));
  return [...ids].filter((id) => activeIds.has(id));
}

interface ProfileRow {
  id: string;
  full_name: string | null;
  phone: string | null;
  notification_email: boolean | null;
  notification_sms: boolean | null;
  notification_push: boolean | null;
  notification_preferences: unknown;
}

interface ContactRow { user_id: string; email: string | null; phone: string | null; full_name: string | null }

interface PlannedSend {
  userId: string;
  channel: NotifyChannel;
  address: string | null;
  name: string | null;
}

function emptyCounts(): Record<NotifyChannel, number> {
  return { in_app: 0, push: 0, email: 0, sms: 0 };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

async function defaultDeps(): Promise<Required<NotifyDeps>> {
  const [integrations, email, twilio, links] = await Promise.all([
    import("@/lib/integrations"),
    import("@/lib/email"),
    import("@/lib/twilio"),
    import("@/lib/supabase/public-config"),
  ]);
  return {
    service: await createServiceClient(),
    pushConfigured: isPushConfigured,
    emailConfigured: integrations.isResendConfigured,
    textConfigured: integrations.isTwilioConfigured,
    sendPush: sendPushToUser,
    sendEmail: email.sendOneEmail,
    sendText: (to, body, opts) => twilio.sendSms(to, body, { ...opts, trackDelivery: true }),
    inQuietHours: async (orgId) => (orgId ? twilio.isOrgInQuietHours(orgId) : twilio.isWithinQuietHours(new Date())),
    appUrl: (path) => {
      try {
        return links.publicAppUrl(path);
      } catch {
        return null;
      }
    },
  };
}

/** Records for outside channels always; for every channel when a dedupe key is given. */
function isRecorded(channel: NotifyChannel, dedupeKey: string | undefined): boolean {
  return Boolean(dedupeKey) || channel === "email" || channel === "sms";
}

export async function notify(input: NotifyInput, overrides: NotifyDeps = {}): Promise<NotifyResult> {
  const result: NotifyResult = { recipients: 0, sent: emptyCounts(), skipped: 0, failed: 0 };
  const needDefaults = !overrides.service || !overrides.sendPush || !overrides.sendEmail || !overrides.sendText
    || !overrides.inQuietHours || !overrides.appUrl || !overrides.pushConfigured || !overrides.emailConfigured
    || !overrides.textConfigured;
  const deps = { ...(needDefaults ? await defaultDeps() : {}), ...overrides } as Required<NotifyDeps>;
  const { service } = deps;
  const orgId = input.orgId ?? null;
  const allowed = new Set<NotifyChannel>(input.channels ?? ["in_app", "push"]);
  const link = inAppLink(input.link);

  let userIds: string[];
  try {
    userIds = await resolveNotifyRecipients(service, orgId, input.to);
  } catch (e) {
    return { ...result, error: e instanceof Error ? e.message : "Could not work out who to tell" };
  }
  const excluded = new Set(input.excludeUserIds ?? []);
  userIds = userIds.filter((id) => !excluded.has(id));
  result.recipients = userIds.length;
  if (userIds.length === 0) return result;

  const { data: profileRows } = await service
    .from("profiles")
    .select("id, full_name, phone, notification_email, notification_sms, notification_push, notification_preferences")
    .in("id", userIds);
  const profiles = new Map(((profileRows ?? []) as ProfileRow[]).map((p) => [p.id, p]));

  const contacts = new Map<string, ContactRow>();
  if (orgId && (allowed.has("email") || allowed.has("sms"))) {
    const { data } = await service
      .from("member_profiles")
      .select("user_id, email, phone, full_name")
      .eq("org_id", orgId)
      .in("user_id", userIds);
    for (const c of (data ?? []) as ContactRow[]) if (c.user_id) contacts.set(c.user_id, c);
  }

  const textsBlocked = allowed.has("sms") && !input.urgent && (await deps.inQuietHours(orgId));

  // Decide each person's channels.
  const planned: PlannedSend[] = [];
  for (const userId of userIds) {
    const profile = profiles.get(userId);
    const prefs = parseNotificationPreferences(profile?.notification_preferences);
    const kindOn = isNotificationTypeEnabled(prefs, input.type);
    const contact = contacts.get(userId);
    const name = contact?.full_name ?? profile?.full_name ?? null;

    if (allowed.has("in_app")) planned.push({ userId, channel: "in_app", address: null, name });
    if (allowed.has("push") && deps.pushConfigured() && profile?.notification_push && kindOn) {
      planned.push({ userId, channel: "push", address: null, name });
    }
    const email = contact?.email?.trim().toLowerCase() || null;
    if (allowed.has("email") && deps.emailConfigured() && email && profile?.notification_email !== false && kindOn) {
      planned.push({ userId, channel: "email", address: email, name });
    }
    const phone = contact?.phone || profile?.phone || null;
    if (allowed.has("sms") && !textsBlocked && deps.textConfigured() && phone && profile?.notification_sms !== false && kindOn) {
      planned.push({ userId, channel: "sms", address: phone, name });
    }
  }

  // The unique key means a row that already exists is not returned: that
  // person already had this message on that channel.
  const key = input.dedupeKey ?? `notify:${randomUUID()}`;
  const recordable = planned.filter((p) => isRecorded(p.channel, input.dedupeKey));
  const deliveryIds = new Map<string, string>();
  if (recordable.length > 0) {
    const { data: inserted, error } = await service
      .from("message_deliveries")
      .upsert(
        recordable.map((p) => ({
          org_id: orgId,
          dedupe_key: key,
          user_id: p.userId,
          recipient_name: p.name,
          channel: p.channel,
          address: p.address,
          status: "sending",
        })),
        { onConflict: "dedupe_key,channel,recipient_key", ignoreDuplicates: true },
      )
      .select("id, user_id, channel");
    if (error) {
      // Without the record "only once" cannot be promised, so email and text
      // stop here. In-app alerts the person can see and clear still go.
      result.error = `Could not record the message (${error.message})`;
    } else {
      for (const row of (inserted ?? []) as Array<{ id: string; user_id: string; channel: string }>) {
        deliveryIds.set(`${row.user_id}:${row.channel}`, row.id);
      }
    }
  }

  const recordFailed = Boolean(result.error);
  const toSend = planned.filter((p) =>
    !isRecorded(p.channel, input.dedupeKey)
    || deliveryIds.has(`${p.userId}:${p.channel}`)
    // In-app alerts the person can see and clear still go when the record failed.
    || (recordFailed && p.channel === "in_app"));
  result.skipped += planned.length - toSend.length;

  const finish = async (
    p: PlannedSend,
    status: "sent" | "failed" | "skipped",
    extra: { provider_id?: string; error_message?: string } = {},
  ) => {
    if (status === "sent") result.sent[p.channel] += 1;
    else if (status === "failed") result.failed += 1;
    else result.skipped += 1;
    const id = deliveryIds.get(`${p.userId}:${p.channel}`);
    if (!id) return;
    await service
      .from("message_deliveries")
      .update({
        status,
        provider_id: extra.provider_id ?? null,
        error_message: extra.error_message ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
  };

  // In-app: one insert for everyone.
  const inApp = toSend.filter((p) => p.channel === "in_app");
  if (inApp.length > 0) {
    const { error } = await service.from("notifications").insert(inApp.map((p) => ({
      user_id: p.userId,
      org_id: orgId,
      type: input.type,
      title: input.title,
      body: input.body ?? null,
      link,
    })));
    for (const p of inApp) await finish(p, error ? "failed" : "sent", error ? { error_message: "The alert could not be saved." } : {});
    if (error) result.error = `Could not save the alerts (${error.message})`;
  }

  const openUrl = deps.appUrl(link ?? "/notifications");
  const outsideLine = openUrl ? `${input.title}. Open TouseOS to see it: ${openUrl}` : `${input.title}. Open TouseOS to see it.`;

  for (const p of toSend.filter((s) => s.channel === "push")) {
    const r = await deps.sendPush(service, p.userId, {
      title: input.title,
      body: "Open TouseOS to see it.",
      url: link ?? "/notifications",
      type: input.type,
    });
    if (r.sent > 0) await finish(p, "sent");
    else await finish(p, r.failed > 0 ? "failed" : "skipped", {
      error_message: r.failed > 0 ? "The phone or browser did not accept the alert." : "No phone or browser is set up for alerts.",
    });
  }

  const emails = toSend.filter((s) => s.channel === "email");
  if (emails.length > 0) {
    const html = `<p style="font-family:sans-serif;font-size:14px;">${escapeHtml(input.title)}</p>`
      + (openUrl ? `<p style="font-family:sans-serif;font-size:14px;"><a href="${escapeHtml(openUrl)}">Open TouseOS to see it</a></p>` : "");
    for (const p of emails) {
      const r = await deps.sendEmail(p.address as string, input.title, html);
      await finish(p, r.ok ? "sent" : "failed", r.ok ? {} : { error_message: r.error ?? "The email could not be sent." });
    }
  }

  const texts = toSend.filter((s) => s.channel === "sms");
  if (texts.length > 0) {
    let orgName: string | undefined;
    if (orgId) {
      const { data } = await service.from("organizations").select("name").eq("id", orgId).maybeSingle();
      orgName = data?.name ? String(data.name) : undefined;
    }
    for (const p of texts) {
      const r = await deps.sendText(p.address as string, outsideLine, {
        orgId: orgId ?? undefined, orgName, deliveryId: deliveryIds.get(`${p.userId}:sms`),
      });
      if (r.sid) await finish(p, "sent", { provider_id: r.sid });
      else await finish(p, wasSkipped(r.status) ? "skipped" : "failed", { error_message: plainTextError(r.status, r.error) });
    }
  }

  return result;
}

/** Not sent on purpose, rather than failed. */
export function wasSkipped(status: string): boolean {
  return status === "opted_out" || status === "no_consent";
}

/** A sentence an officer can act on, for a text that did not go out. */
export function plainTextError(status: string, error?: string): string {
  if (status === "opted_out") return "This person replied STOP and does not get texts.";
  if (status === "try_again") return "We couldn't check whether this person agreed to texts. Try again in a few minutes.";
  if (status === "no_consent") return "This recruit hasn't agreed to get texts.";
  if (status === "limit_reached") return "The chapter reached its daily text limit.";
  if (error && /invalid phone/i.test(error)) return "The phone number on file is not valid.";
  if (error && /not configured/i.test(error)) return "Texting is not set up yet.";
  return "The text could not be sent.";
}

interface CreateNotificationParams {
  userId: string;
  orgId?: string;
  type: string;
  title: string;
  body?: string;
  link?: string;
  sendPush?: boolean;
  dedupeKey?: string;
}

/**
 * One in-app alert (and push, unless `sendPush` is false) for one person.
 * Kept for existing callers; it goes through `notify()`. When an org is given,
 * the person must be an active member of it.
 */
export async function createNotification(
  _supabase: SupabaseClient,
  params: CreateNotificationParams,
) {
  const r = await notify({
    orgId: params.orgId ?? null,
    to: { userIds: [params.userId] },
    type: params.type,
    title: params.title,
    body: params.body,
    link: params.link,
    channels: params.sendPush === false ? ["in_app"] : ["in_app", "push"],
    dedupeKey: params.dedupeKey,
  });
  if (params.orgId && r.recipients === 0) return { error: { message: "Recipient is not a member of this organization" } };
  if (r.error) return { error: { message: r.error } };
  return { error: null };
}

/**
 * Tells every officer (every officer role, and holders of custom seats), or,
 * with `permission`, everyone whose role grants it.
 */
export async function notifyOrgOfficers(
  _supabase: SupabaseClient,
  orgId: string,
  params: Omit<CreateNotificationParams, "userId" | "orgId"> & { permission?: Permission },
) {
  const r = await notify({
    orgId,
    to: params.permission ? { permission: params.permission } : { officers: true },
    type: params.type,
    title: params.title,
    body: params.body,
    link: params.link,
    channels: params.sendPush === false ? ["in_app"] : ["in_app", "push"],
    dedupeKey: params.dedupeKey,
  });
  return { error: r.error ? { message: r.error } : null, recipients: r.recipients };
}
