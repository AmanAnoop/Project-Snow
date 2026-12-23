import { escapeHtml, memberJoinPath } from "@/lib/invite-links";
import "server-only";

import { Resend } from "resend";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPlatformSecretSync } from "@/lib/platform-secrets";
import { officerUserIds } from "@/lib/notifications";
import { publicAppUrl } from "@/lib/supabase/public-config";

export function getResendFromEmail(): string {
  return getPlatformSecretSync("RESEND_FROM_EMAIL") ?? "TouseOS <onboarding@resend.dev>";
}

export function getResendClient() {
  const key = getPlatformSecretSync("RESEND_API_KEY");
  if (!key) return null;
  return new Resend(key);
}

/** Who a chapter message can go to. Shared by email and text so both pick the same people. */
export const MESSAGE_AUDIENCES = ["all", "active", "officers", "new_members", "unpaid", "alumni"] as const;
export type MessageAudience = (typeof MESSAGE_AUDIENCES)[number];

export function parseMessageAudience(raw: unknown): MessageAudience {
  return (MESSAGE_AUDIENCES as readonly string[]).includes(String(raw)) ? (raw as MessageAudience) : "active";
}

/** Plain name for an audience, for screens and confirmations. */
export const MESSAGE_AUDIENCE_LABELS: Record<MessageAudience, string> = {
  all: "Everyone in the chapter",
  active: "Everyone in the chapter",
  officers: "Officers",
  new_members: "New members",
  unpaid: "Members who owe dues",
  alumni: "Alumni",
};

export interface AudienceMember {
  member_id: string;
  user_id: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
}

/**
 * The members an audience names. Pass the server's own (service) client,
 * after checking the caller may send to the chapter: phone numbers are
 * private, and a signed-in member's client cannot read them.
 *
 * Officers are worked out from the member
 * list (every officer role and every custom seat), not from a fixed list,
 * so chairs such as standards, philanthropy, new member, alumni and PR are
 * never left out.
 */
export async function resolveAudienceMembers(
  supabase: SupabaseClient,
  orgId: string,
  audience: string,
): Promise<AudienceMember[]> {
  const key = parseMessageAudience(audience);
  let query = supabase
    .from("member_profiles")
    .select("id, user_id, full_name, email, phone, membership_status, payment_status")
    .eq("org_id", orgId);

  switch (key) {
    case "officers": {
      const ids = await officerUserIds(supabase, orgId);
      if (ids.length === 0) return [];
      query = query.in("user_id", ids);
      break;
    }
    case "new_members":
      query = query.eq("membership_status", "new_member");
      break;
    case "unpaid":
      query = query.in("membership_status", ["active", "new_member"]).neq("payment_status", "current");
      break;
    case "alumni":
      query = query.eq("membership_status", "alumni");
      break;
    case "active":
    case "all":
    default:
      query = query.in("membership_status", ["active", "new_member"]);
      break;
  }

  const { data, error } = await query;
  if (error) throw new Error(`Could not read the member list (${error.message})`);
  const seen = new Set<string>();
  const out: AudienceMember[] = [];
  for (const m of (data ?? []) as Array<{ id: string; user_id: string | null; full_name: string | null; email: string | null; phone: string | null }>) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push({
      member_id: m.id,
      user_id: m.user_id,
      full_name: m.full_name ?? "Member",
      email: m.email?.trim() || null,
      phone: m.phone?.trim() || null,
    });
  }
  return out;
}

export async function getAudienceMembers(
  supabase: SupabaseClient,
  orgId: string,
  audience: string,
): Promise<Array<{ email: string; full_name: string }>> {
  const members = await resolveAudienceMembers(supabase, orgId, audience);
  const seen = new Set<string>();
  return members
    .filter((m) => {
      const email = m.email?.toLowerCase();
      if (!email || seen.has(email)) return false;
      seen.add(email);
      return true;
    })
    .map((m) => ({ email: m.email as string, full_name: m.full_name }));
}

/** One email. Never throws; says why it failed in plain words. */
export async function sendOneEmail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  const resend = getResendClient();
  if (!resend) return { ok: false, error: "Email is not set up yet." };
  try {
    const { error } = await resend.emails.send({ from: getResendFromEmail(), to, subject, html });
    if (error) return { ok: false, error: "The email service did not accept this email." };
    return { ok: true };
  } catch {
    return { ok: false, error: "The email could not be sent." };
  }
}

export async function sendBulkEmail(options: {
  to: string[];
  subject: string;
  html: string;
}): Promise<{ sent: number; failed: number; mode: "live" | "log" }> {
  if (options.to.length === 0) {
    return { sent: 0, failed: 0, mode: "log" };
  }

  const resend = getResendClient();
  if (!resend) {
    console.info("[email:blast]", options.subject, `→ ${options.to.length} recipient(s)`);
    return { sent: 0, failed: 0, mode: "log" };
  }

  let sent = 0;
  let failed = 0;

  // Resend batch — send in chunks of 50
  for (let i = 0; i < options.to.length; i += 50) {
    const batch = options.to.slice(i, i + 50);
    try {
      await resend.batch.send(
        batch.map((email) => ({
          from: getResendFromEmail(),
          to: email,
          subject: options.subject,
          html: options.html,
        })),
      );
      sent += batch.length;
    } catch {
      failed += batch.length;
    }
  }

  return { sent, failed, mode: "live" };
}

export async function sendInviteEmail(options: {
  to: string;
  orgName: string;
  inviteCode: string;
  appUrl?: string;
}): Promise<{ sent: boolean; mode: "live" | "log" }> {
  // The shared link helper: never a localhost or "undefined" link in an email.
  let link: string;
  try {
    link = publicAppUrl(memberJoinPath(options.inviteCode), options.appUrl);
  } catch {
    console.error("[email:invite] the app's address is not set (NEXT_PUBLIC_APP_URL); no invite sent");
    return { sent: false, mode: "log" };
  }
  const base = new URL(link).origin;
  const html = `
    <p style="font-family:sans-serif;font-size:14px;">You've been invited to join <strong>${escapeHtml(options.orgName)}</strong> on TouseOS.</p>
    <p style="font-family:sans-serif;font-size:14px;"><a href="${escapeHtml(link)}">Join ${escapeHtml(options.orgName)}</a></p>
    <p style="font-family:sans-serif;font-size:14px;">If the link does not open, go to ${escapeHtml(base)}/onboarding, choose "Join with invite code" and enter <strong>${escapeHtml(options.inviteCode)}</strong>.</p>
  `;
  const resend = getResendClient();
  if (!resend) {
    console.info("[email:invite] email is not set up; invite logged only");
    return { sent: false, mode: "log" };
  }
  try {
    const { error } = await resend.emails.send({
      from: getResendFromEmail(),
      to: options.to,
      subject: `Invitation to join ${options.orgName} on TouseOS`,
      html,
    });
    if (error) return { sent: false, mode: "live" };
    return { sent: true, mode: "live" };
  } catch {
    return { sent: false, mode: "log" };
  }
}

export function textToHtml(text: string): string {
  const escape = (value: string) =>
    value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
  return String(text)
    .split("\n")
    .map((line) => `<p style="margin:0 0 8px;font-family:sans-serif;font-size:14px;">${escape(line) || "&nbsp;"}</p>`)
    .join("");
}
