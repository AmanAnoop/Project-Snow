import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requirePermission } from "@/lib/api-org-role";
import { processDueScheduledMessages } from "@/lib/scheduled-comms";
import { createServiceClient } from "@/lib/supabase/server";
import { isOrgInQuietHours } from "@/lib/twilio";

/** Room for the first batch of a send; the scheduled job does the rest. */
export const maxDuration = 60;

/**
 * A second officer approves or turns down a text to the whole chapter.
 * The database refuses an approval from the person who wrote it, or from
 * someone who may not send chapter texts.
 */
export const POST = orgRoute(
  {
    body: z.object({
      id: uuid,
      approve: z.boolean(),
      /** The words and audience the approver was shown. */
      expectedBody: z.string().max(20_000).optional(),
      expectedAudience: z.string().max(50).optional(),
    }),
    resolveOrgId: async ({ supabase, body }) =>
      (await supabase.from("scheduled_messages").select("org_id").eq("id", body.id).maybeSingle()).data?.org_id,
  },
  async ({ supabase, user, orgId, body }) => {
    const denied = await requirePermission(supabase, orgId, "send_mass_texts");
    if (denied) return denied;
    const { data: msg } = await supabase
      .from("scheduled_messages")
      .select("id, status, created_by, recipient_count, scheduled_for")
      .eq("id", body.id)
      .maybeSingle();
    if (!msg) return NextResponse.json({ error: "We couldn't find that message." }, { status: 404 });
    if (msg.status !== "pending_approval") {
      return NextResponse.json({ error: "This text is no longer waiting for approval." }, { status: 409 });
    }
    if (body.approve && (body.expectedBody === undefined || body.expectedAudience === undefined)) {
      return NextResponse.json({ error: "Open the text again and approve what you see." }, { status: 400 });
    }
    if (body.approve && msg.created_by === user.id) {
      return NextResponse.json({ error: "Someone other than the writer has to approve this text." }, { status: 403 });
    }

    const { data: status, error } = await supabase.rpc("review_scheduled_message", {
      p_id: body.id,
      p_approve: body.approve,
      p_expected_body: body.approve ? body.expectedBody : null,
      p_expected_audience: body.approve ? [body.expectedAudience] : null,
    });
    if (error) {
      return NextResponse.json({
        error: error.code === "42501" ? "You can't approve this text." : "The approval could not be saved. Try again.",
      }, { status: error.code === "42501" ? 403 : 500 });
    }
    if (!status) {
      return NextResponse.json({
        error: body.approve
          ? "This text changed since you opened it, or it is no longer waiting. Refresh and read it again before approving."
          : "This text is no longer waiting for approval.",
      }, { status: 409 });
    }

    if (!body.approve) {
      return NextResponse.json({ status: "rejected", message: "Turned down. The text will not be sent." });
    }

    const due = new Date(String(msg.scheduled_for)).getTime() <= Date.now();
    if (!due) {
      return NextResponse.json({ status: "scheduled", message: "Approved. It will go out at the scheduled time." });
    }
    if (await isOrgInQuietHours(orgId)) {
      return NextResponse.json({ status: "scheduled", message: "Approved. It is quiet hours (9 PM to 9 AM), so it will go out at 9 AM." });
    }
    const service = await createServiceClient();
    const result = await processDueScheduledMessages(service, { onlyId: body.id, respectQuietHours: true, timeBudgetMs: 15_000 });
    return NextResponse.json({
      status: result.processed > 0 ? "sent" : "sending",
      message: result.processed > 0
        ? `Approved and sent to ${msg.recipient_count ?? "the"} people.`
        : "Approved. It is going out now. Delivery results show under Sent messages.",
    });
  },
);
