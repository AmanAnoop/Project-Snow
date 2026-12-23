import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requirePermission } from "@/lib/api-org-role";

interface DeliveryRow {
  scheduled_message_id: string | null;
  recipient_name: string | null;
  status: string;
  error_message: string | null;
  updated_at: string;
}

/**
 * What happened to each recent chapter text and email: how many went out,
 * reached the phone, or failed, and who it failed for, with a plain reason.
 * Read through the officer's own session, so the database decides who may
 * see it (the officers who send chapter messages).
 */
export const GET = orgRoute(
  { query: z.object({ orgId: uuid }).passthrough() },
  async ({ supabase, orgId }) => {
    const denied = await requirePermission(supabase, orgId, "send_mass_texts");
    if (denied) return denied;
    const { data: messages, error } = await supabase
      .from("scheduled_messages")
      .select("id, channel, title, body, audience, status, scheduled_for, sent_at, recipient_count, is_emergency, approval_required, created_by, approved_by")
      .eq("org_id", orgId)
      .in("channel", ["sms", "email"])
      .order("scheduled_for", { ascending: false })
      .limit(20);
    if (error) throw error;

    const ids = (messages ?? []).map((m) => m.id);
    const deliveries: DeliveryRow[] = [];
    for (let i = 0; i < ids.length; i += 10) {
      const { data, error: dErr } = await supabase
        .from("message_deliveries")
        .select("scheduled_message_id, recipient_name, status, error_message, updated_at")
        .in("scheduled_message_id", ids.slice(i, i + 10))
        .limit(5000);
      if (dErr) throw dErr;
      deliveries.push(...((data ?? []) as DeliveryRow[]));
    }

    const byMessage = new Map<string, DeliveryRow[]>();
    for (const d of deliveries) {
      if (!d.scheduled_message_id) continue;
      const list = byMessage.get(d.scheduled_message_id) ?? [];
      list.push(d);
      byMessage.set(d.scheduled_message_id, list);
    }

    return NextResponse.json({
      messages: (messages ?? []).map((m) => {
        const rows = byMessage.get(m.id) ?? [];
        const count = (s: string) => rows.filter((r) => r.status === s).length;
        return {
          ...m,
          counts: {
            waiting: count("queued") + count("sending"),
            sent: count("sent"),
            delivered: count("delivered"),
            failed: count("failed"),
            skipped: count("skipped"),
          },
          problems: rows
            .filter((r) => r.status === "failed" || r.status === "skipped")
            .slice(0, 50)
            .map((r) => ({ name: r.recipient_name ?? "Member", status: r.status, reason: r.error_message ?? "" })),
        };
      }),
    });
  },
);
