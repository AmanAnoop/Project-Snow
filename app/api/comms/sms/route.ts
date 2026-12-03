import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { getAudienceMembers, sendBulkEmail, textToHtml } from "@/lib/email";
import { isTwilioConfigured } from "@/lib/integrations";
import { sendMassSms, isOrgInQuietHours } from "@/lib/twilio";
import { getOrgSmsDisplayName } from "@/lib/sms-branding";

const MAX_BROADCAST_RECIPIENTS = 500;
const MAX_BROADCAST_LENGTH = 1000;

const broadcastBody = z.object({
  orgId: uuid,
  body: z.string().trim().min(1).max(MAX_BROADCAST_LENGTH),
  audience: z.string().max(50).default("active"),
  channel: z.enum(["sms", "email"]).default("sms"),
});

export const POST = orgRoute(
  { body: broadcastBody, permission: "send_mass_texts" },
  async ({ supabase, user, orgId, body: { body, audience, channel } }) => {
  if (channel === "sms") {
    if (!isTwilioConfigured()) {
      return NextResponse.json(
        { error: "Twilio SMS is not configured. Add TWILIO_* keys in your deployment environment." },
        { status: 503 },
      );
    }

    if ((await isOrgInQuietHours(orgId))) {
      return NextResponse.json({ error: "Quiet hours (9pm–9am). Try again later." }, { status: 429 });
    }

    const { data: members } = await supabase
      .from("member_profiles")
      .select("full_name, phone")
      .eq("org_id", orgId)
      .eq("membership_status", "active")
      .not("phone", "is", null);

    const recipients = (members ?? [])
      .filter((m: { phone: string | null }) => m.phone)
      .map((m: { phone: string; full_name: string }) => ({ phone: m.phone, name: m.full_name }));

    if (recipients.length > MAX_BROADCAST_RECIPIENTS) {
      return NextResponse.json({ error: `Too many recipients (max ${MAX_BROADCAST_RECIPIENTS} per broadcast)` }, { status: 400 });
    }

    if (recipients.length === 0) {
      return NextResponse.json({ error: "No members with phone numbers on file" }, { status: 400 });
    }

    const orgName = await getOrgSmsDisplayName(supabase, orgId);
    const results = await sendMassSms(recipients, body.trim(), undefined, { orgName, orgId: orgId });
    const sent = results.filter((r) => r.status !== "failed" && !r.error).length;
    const failed = results.length - sent;

    await supabase.from("audit_logs").insert({
      org_id: orgId,
      actor_id: user.id,
      action: "org_sms_broadcast",
      resource_type: "comms",
      metadata: { recipient_count: recipients.length, sent, failed },
    });

    return NextResponse.json({
      sent,
      failed,
      message: sent > 0 ? `Sent ${sent} SMS messages` : "SMS not configured or all failed",
    });
  }

  const members = await getAudienceMembers(supabase, orgId, audience);
  const emails = members.map((m) => m.email);
  const result = await sendBulkEmail({
    to: emails,
    subject: "Message from your chapter",
    html: textToHtml(body.trim()),
  });

  return NextResponse.json({
    sent: result.sent,
    mode: result.mode,
    message: result.mode === "live" ? `Emailed ${result.sent} members` : "Logged (set RESEND_API_KEY for live email)",
  });
  },
);
