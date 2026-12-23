import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { MESSAGE_AUDIENCES } from "@/lib/email";
import { requirePermission } from "@/lib/api-org-role";
import { requireAnyPermission } from "@/lib/chat-access";
import { queueChapterMessage } from "@/lib/scheduled-comms";

/**
 * Scheduled chapter messages. Officers see their chapter's list; texts and
 * emails need the permission to send them (the database checks this too),
 * and a text to the whole chapter waits for a second officer.
 */
export const GET = orgRoute(
  { query: z.object({ orgId: uuid }).passthrough() },
  async ({ supabase, orgId }) => {
    const denied = await requireAnyPermission(supabase, orgId, ["send_announcements", "send_mass_texts"]);
    if (denied) return denied;
    const { data, error } = await supabase
      .from("scheduled_messages")
      .select("id, channel, title, body, audience, scheduled_for, status, created_by, approval_required, approved_by, approved_at, is_emergency, recipient_count, sent_at, finished_at")
      .eq("org_id", orgId)
      .order("scheduled_for", { ascending: false })
      .limit(100);
    if (error) throw error;
    return NextResponse.json({ messages: data ?? [] });
  },
);

const scheduleBody = z.object({
  orgId: uuid,
  channel: z.enum(["announcement", "email", "sms"]).default("announcement"),
  title: z.string().trim().max(200).optional().nullable(),
  body: z.string().trim().min(1).max(20_000),
  audience: z.enum(MESSAGE_AUDIENCES).default("all"),
  scheduledFor: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Pick a date and time"),
});

export const POST = orgRoute(
  { body: scheduleBody },
  async ({ supabase, orgId, body }) => {
    // Announcements need the announcement permission; chapter texts and emails need the texting one.
    const denied = await requirePermission(supabase, orgId, body.channel === "announcement" ? "send_announcements" : "send_mass_texts");
    if (denied) return denied;
    if (body.channel === "sms" && body.body.length > 1000) {
      return NextResponse.json({ error: "A text can be at most 1,000 characters." }, { status: 400 });
    }
    if (body.channel === "announcement") {
      const { data, error } = await supabase.from("scheduled_messages").insert({
        org_id: orgId,
        channel: "announcement",
        title: body.title ?? null,
        body: body.body,
        audience: [body.audience],
        scheduled_for: new Date(body.scheduledFor).toISOString(),
      }).select("id, status").single();
      if (error) throw error;
      return NextResponse.json({ message: data, notice: "Scheduled." });
    }

    const queued = await queueChapterMessage(supabase, {
      orgId,
      channel: body.channel,
      title: body.title ?? null,
      body: body.body,
      audience: body.audience,
      scheduledFor: new Date(body.scheduledFor).toISOString(),
    });
    if (!queued.ok) return NextResponse.json({ error: queued.error }, { status: 403 });
    return NextResponse.json({
      message: { id: queued.id, status: queued.status },
      notice: queued.status === "pending_approval"
        ? "Scheduled. A second officer needs to approve this text before it goes out."
        : "Scheduled.",
    });
  },
);

export const DELETE = orgRoute(
  {
    query: z.object({ id: uuid }).passthrough(),
    resolveOrgId: async ({ supabase, query }) =>
      (await supabase.from("scheduled_messages").select("org_id").eq("id", query.id).maybeSingle()).data?.org_id,
  },
  async ({ supabase, orgId, query }) => {
    const denied = await requireAnyPermission(supabase, orgId, ["send_announcements", "send_mass_texts"]);
    if (denied) return denied;
    const { data, error } = await supabase
      .from("scheduled_messages")
      .update({ status: "cancelled" })
      .eq("id", query.id)
      .in("status", ["scheduled", "pending_approval"])
      .select("id");
    if (error) throw error;
    if (!data || data.length === 0) {
      return NextResponse.json({ error: "This message has already gone out or was already cancelled." }, { status: 409 });
    }
    return NextResponse.json({ success: true });
  },
);
