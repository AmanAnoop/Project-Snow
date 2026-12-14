import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";

export interface PnmAttendance {
  /** PNM id → events checked in at. */
  attended: Record<string, number>;
  /** PNM id → events invited to. */
  invited: Record<string, number>;
  /** Per PNM, the events with their invite / check-in state (newest first). */
  events: Record<string, Array<{ eventId: string; title: string; startsAt: string; checkedIn: boolean; rsvpStatus: string }>>;
}

/** Event invites and check-ins per PNM, for the recruitment board. */
export const GET = orgRoute(
  { query: z.object({ org_id: uuid }), permission: "view_recruitment" },
  async ({ supabase, orgId }) => {
    const { data, error } = await supabase
      .from("event_pnm_invites")
      .select("pnm_id, event_id, checked_in, rsvp_status, events ( title, starts_at )")
      .eq("org_id", orgId);
    if (error) return jsonError(error.message, 500);

    const out: PnmAttendance = { attended: {}, invited: {}, events: {} };
    for (const row of data ?? []) {
      const pnmId = String(row.pnm_id);
      const ev = Array.isArray(row.events) ? row.events[0] : row.events;
      out.invited[pnmId] = (out.invited[pnmId] ?? 0) + 1;
      if (row.checked_in) out.attended[pnmId] = (out.attended[pnmId] ?? 0) + 1;
      (out.events[pnmId] ??= []).push({
        eventId: String(row.event_id),
        title: String((ev as { title?: string } | null)?.title ?? "Event"),
        startsAt: String((ev as { starts_at?: string } | null)?.starts_at ?? ""),
        checkedIn: Boolean(row.checked_in),
        rsvpStatus: String(row.rsvp_status ?? "pending"),
      });
    }
    for (const list of Object.values(out.events)) list.sort((a, b) => b.startsAt.localeCompare(a.startsAt));
    return NextResponse.json(out);
  },
);

/**
 * Mark (or unmark) that a PNM attended an event. Creates the invite if the
 * PNM was a walk-in. A database trigger moves a lead to "met" on check-in.
 */
export const POST = orgRoute(
  {
    body: z.object({ orgId: uuid, pnmId: uuid, eventId: uuid, attended: z.boolean() }),
    permission: "manage_recruitment",
  },
  async ({ supabase, orgId, body }) => {
    const [{ data: lead }, { data: event }] = await Promise.all([
      supabase.from("pnm_leads").select("id").eq("id", body.pnmId).eq("org_id", orgId).maybeSingle(),
      supabase.from("events").select("id").eq("id", body.eventId).eq("org_id", orgId).maybeSingle(),
    ]);
    if (!lead) return jsonError("PNM not found", 404);
    if (!event) return jsonError("Event not found", 404);

    const now = new Date().toISOString();
    const { data: existing } = await supabase
      .from("event_pnm_invites")
      .select("id, rsvp_status")
      .eq("event_id", body.eventId)
      .eq("pnm_id", body.pnmId)
      .maybeSingle();

    if (existing) {
      const { error } = await supabase
        .from("event_pnm_invites")
        .update({
          checked_in: body.attended,
          checked_in_at: body.attended ? now : null,
          ...(body.attended && existing.rsvp_status === "pending" ? { rsvp_status: "going" } : {}),
        })
        .eq("id", existing.id);
      if (error) return jsonError(error.message, 500);
    } else if (body.attended) {
      const { error } = await supabase.from("event_pnm_invites").insert({
        org_id: orgId,
        event_id: body.eventId,
        pnm_id: body.pnmId,
        checked_in: true,
        checked_in_at: now,
        rsvp_status: "going",
      });
      if (error) return jsonError(error.message, 500);
    }
    return NextResponse.json({ ok: true });
  },
);
