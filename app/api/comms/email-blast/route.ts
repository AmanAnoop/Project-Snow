import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { getAudienceMembers, sendBulkEmail, textToHtml } from "@/lib/email";

const emailBlastBody = z.object({
  orgId: uuid,
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20_000),
  audience: z.string().max(50).optional(),
});

export const POST = orgRoute(
  { body: emailBlastBody, permission: "send_mass_texts" },
  async ({ supabase, user, orgId, body: { subject, body, audience } }) => {
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).single();
  const members = await getAudienceMembers(supabase, orgId, audience ?? "all");
  const emails = members.map((m) => m.email);

  const html = textToHtml(body);
  const result = await sendBulkEmail({ to: emails, subject, html });

  await supabase.from("announcements").insert({
    org_id: orgId,
    author_id: user.id,
    author_name: String(profile?.full_name ?? "Officer"),
    title: `📧 Email blast: ${subject}`,
    body,
    audience: [audience ?? "all"],
    pinned: false,
  });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    actor_name: String(profile?.full_name ?? "Officer"),
    action: "email_blast_sent",
    resource_type: "announcements",
    metadata: {
      subject,
      audience,
      recipient_count: emails.length,
      sent: result.sent,
      mode: result.mode,
    },
  });

  const message = result.mode === "live"
    ? `Sent ${result.sent} email${result.sent !== 1 ? "s" : ""} via Resend.`
    : `Email blast logged for ${emails.length} recipients. Add RESEND_API_KEY and RESEND_FROM_EMAIL to send live emails.`;

  return NextResponse.json({
    success: true,
    recipientCount: emails.length,
    sent: result.sent,
    mode: result.mode,
    message,
  });
  },
);
