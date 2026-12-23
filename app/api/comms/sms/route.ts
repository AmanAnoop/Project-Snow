import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requirePermission } from "@/lib/api-org-role";
import { MESSAGE_AUDIENCES, MESSAGE_AUDIENCE_LABELS } from "@/lib/email";
import { isResendConfigured, isTwilioConfigured } from "@/lib/integrations";
import { notify } from "@/lib/notifications";
import { previewAudience, processDueScheduledMessages, queueChapterMessage } from "@/lib/scheduled-comms";
import { createServiceClient } from "@/lib/supabase/server";
import { isOrgInQuietHours } from "@/lib/twilio";

/** Room for the first batch of a send; the scheduled job does the rest. */
export const maxDuration = 60;

const MAX_BROADCAST_LENGTH = 1000;
/** How long this request helps send before the scheduled job takes over. */
const SEND_NOW_BUDGET_MS = 15_000;

const broadcastBody = z.object({
  orgId: uuid,
  body: z.string().trim().max(MAX_BROADCAST_LENGTH).default(""),
  subject: z.string().trim().max(200).optional(),
  audience: z.enum(MESSAGE_AUDIENCES).default("active"),
  channel: z.enum(["sms", "email"]).default("sms"),
  /** Only count who would get it; send nothing. */
  preview: z.boolean().default(false),
  /** Skips the second-officer approval; written to the activity log. */
  emergency: z.boolean().default(false),
});

const NOT_SET_UP = {
  sms: "Texting is not set up yet. The chapter owner can finish setup in Settings, under Integrations.",
  email: "Email is not set up yet. The chapter owner can finish setup in Settings, under Integrations.",
};

/**
 * Chapter text or email to one audience.
 *
 * With `preview: true` it returns the exact number of people who will get it.
 * Otherwise the message is queued for the scheduled-message job (so a send to
 * the whole chapter cannot time out) and this request helps send the first
 * batch. A text to the whole chapter waits for a second officer, unless it is
 * marked as an emergency.
 */
export const POST = orgRoute(
  { body: broadcastBody },
  async ({ supabase, user, orgId, body: input }) => {
    const denied = await requirePermission(supabase, orgId, "send_mass_texts");
    if (denied) return denied;
    const service = await createServiceClient();
    const configured = input.channel === "sms" ? isTwilioConfigured() : isResendConfigured();
    const counts = await previewAudience(service, orgId, input.audience, input.channel, { emergency: input.emergency });

    if (input.preview) {
      return NextResponse.json({
        ...counts,
        audienceLabel: MESSAGE_AUDIENCE_LABELS[input.audience],
        configured,
        notSetUpMessage: configured ? null : NOT_SET_UP[input.channel],
      });
    }

    if (!input.body) {
      return NextResponse.json({ error: "Write a message first." }, { status: 400 });
    }
    if (!configured) {
      return NextResponse.json({ error: NOT_SET_UP[input.channel] }, { status: 503 });
    }
    if (input.emergency && input.channel !== "sms") {
      return NextResponse.json({ error: "Only texts can be sent as an emergency." }, { status: 400 });
    }
    if (counts.willReceive === 0) {
      return NextResponse.json({
        error: input.channel === "sms"
          ? "Nobody in this group can get texts. Check that phone numbers are on the roster."
          : "Nobody in this group has an email address on the roster.",
      }, { status: 400 });
    }

    const queued = await queueChapterMessage(supabase, {
      orgId,
      channel: input.channel,
      title: input.channel === "email" ? (input.subject || "Message from your chapter") : null,
      body: input.body,
      audience: input.audience,
      emergency: input.emergency,
      recipientCount: counts.willReceive,
    });
    if (!queued.ok) {
      return NextResponse.json({ error: queued.error }, { status: 403 });
    }

    if (queued.status === "pending_approval") {
      await notify({
        orgId,
        to: { permission: "send_mass_texts" },
        excludeUserIds: [user.id],
        type: "general",
        title: "A chapter text is waiting for your approval",
        body: `${counts.willReceive} people will get it once a second officer approves.`,
        link: "/comms",
        dedupeKey: `approval:${queued.id}`,
      });
      return NextResponse.json({
        id: queued.id,
        status: "pending_approval",
        willReceive: counts.willReceive,
        message: `Saved. A second officer needs to approve this text before it goes to ${counts.willReceive} people.`,
      });
    }

    if (input.channel === "sms" && !input.emergency && (await isOrgInQuietHours(orgId))) {
      return NextResponse.json({
        id: queued.id,
        status: "scheduled",
        willReceive: counts.willReceive,
        message: `It is quiet hours (9 PM to 9 AM), so the text to ${counts.willReceive} people will go out at 9 AM.`,
      });
    }

    const result = await processDueScheduledMessages(service, {
      onlyId: queued.id,
      respectQuietHours: true,
      timeBudgetMs: SEND_NOW_BUDGET_MS,
    });
    const what = input.channel === "sms" ? "text" : "email";
    return NextResponse.json({
      id: queued.id,
      status: result.processed > 0 ? "sent" : "sending",
      willReceive: counts.willReceive,
      emergency: input.emergency,
      message: result.processed > 0
        ? `Your ${what} went out to ${counts.willReceive} people. Delivery results show under Sent messages.`
        : `Your ${what} to ${counts.willReceive} people is going out now. Delivery results show under Sent messages.`,
    });
  },
);
