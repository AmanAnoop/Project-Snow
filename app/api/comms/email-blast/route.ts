import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requirePermission } from "@/lib/api-org-role";
import { MESSAGE_AUDIENCES } from "@/lib/email";
import { isResendConfigured } from "@/lib/integrations";
import { previewAudience, processDueScheduledMessages, queueChapterMessage } from "@/lib/scheduled-comms";
import { createServiceClient } from "@/lib/supabase/server";

/** Room for the first batch of a send; the scheduled job does the rest. */
export const maxDuration = 60;

const emailBlastBody = z.object({
  orgId: uuid,
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(20_000),
  audience: z.enum(MESSAGE_AUDIENCES).optional(),
});

/**
 * Chapter email. Always saved as an announcement; when email is set up it is
 * queued for the scheduled-message job, which sends it in batches.
 */
export const POST = orgRoute(
  { body: emailBlastBody },
  async ({ supabase, user, orgId, body: { subject, body, audience } }) => {
    const denied = await requirePermission(supabase, orgId, "send_mass_texts");
    if (denied) return denied;
    const audienceKey = audience ?? "all";
    const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
    const service = await createServiceClient();
    const counts = await previewAudience(service, orgId, audienceKey, "email");

    const saveAnnouncement = async () => {
      const { error } = await supabase.from("announcements").insert({
        org_id: orgId,
        author_id: user.id,
        author_name: String(profile?.full_name ?? "Officer"),
        title: `📧 Email blast: ${subject}`,
        body,
        audience: [audienceKey],
        pinned: false,
      });
      return !error;
    };

    if (!isResendConfigured()) {
      if (!(await saveAnnouncement())) {
        return NextResponse.json({ error: "The email could not be saved. Try again." }, { status: 500 });
      }
      return NextResponse.json({
        success: true,
        recipientCount: counts.willReceive,
        sent: 0,
        mode: "log",
        message: "Saved as an announcement. Email is not set up yet, so no emails were sent. The chapter owner can finish setup in Settings, under Integrations.",
      });
    }

    if (counts.willReceive === 0) {
      if (!(await saveAnnouncement())) {
        return NextResponse.json({ error: "The email could not be saved. Try again." }, { status: 500 });
      }
      return NextResponse.json({
        success: true,
        recipientCount: 0,
        sent: 0,
        mode: "live",
        message: "Saved as an announcement. Nobody in this group has an email address on the roster, so no emails were sent.",
      });
    }

    const queued = await queueChapterMessage(supabase, {
      orgId,
      channel: "email",
      title: subject,
      body,
      audience: audienceKey,
      recipientCount: counts.willReceive,
    });
    if (!queued.ok) return NextResponse.json({ error: queued.error }, { status: 403 });
    // The announcement copy is saved only once the email itself is queued.
    const announced = await saveAnnouncement();

    const result = await processDueScheduledMessages(service, { onlyId: queued.id, timeBudgetMs: 15_000 });

    return NextResponse.json({
      success: true,
      id: queued.id,
      recipientCount: counts.willReceive,
      mode: "live",
      message: (result.processed > 0
        ? `Your email went out to ${counts.willReceive} people. Delivery results show under Sent messages.`
        : `Your email to ${counts.willReceive} people is going out now. Delivery results show under Sent messages.`)
        + (announced ? "" : " The announcement copy could not be saved."),
    });
  },
);
