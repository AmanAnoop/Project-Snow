import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { doorCheckIn } from "@/app/api/events/checkin/door-check-in";
import { requireEventPermission } from "@/lib/api-org-role";

const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("check_in"),
    kind: z.enum(["member", "rsvp", "pnm"]),
    id: uuid,
    method: z.enum(["manual", "qr"]).default("manual"),
  }),
  z.object({ action: z.literal("undo"), kind: z.enum(["rsvp", "pnm"]), id: uuid }),
  z.object({ action: z.literal("walk_in"), name: z.string().trim().min(1).max(120) }),
]);

/**
 * Everything the door does, on the server: check a member, an RSVP or an
 * invited recruit in, undo a check-in, or add a walk-in guest. Door access
 * for this event is checked here and again in the database, which also
 * handles two phones at once.
 */
export const POST = orgRoute(
  {
    params: z.object({ id: uuid }),
    body,
    resolveOrgId: async ({ supabase, params }) =>
      (await supabase.from("events").select("org_id").eq("id", params.id).maybeSingle()).data?.org_id,
  },
  async ({ supabase, user, orgId, params, body: input }) => {
    const eventId = params.id;
    // Door access for this event: a seat with scan_tickets, or one-night door
    // access the President or owner gave for this event (migration 104).
    const denied = await requireEventPermission(supabase, eventId, "scan_tickets");
    if (denied) return denied;

    if (input.action === "undo") {
      const { data, error } = await supabase.rpc("event_door_undo_check_in", {
        p_event_id: eventId,
        p_kind: input.kind,
        p_target: input.id,
      });
      if (error) throw error;
      return NextResponse.json(data);
    }

    if (input.action === "walk_in") {
      // A database step that checks door access itself, so a one-night door
      // helper can add a guest without being able to write check-ins directly.
      const { data, error } = await supabase.rpc("event_door_add_guest", {
        p_event_id: eventId,
        p_name: input.name,
      });
      if (error) throw error;
      const guest = (data ?? {}) as { id?: string; name?: string; checked_in_at?: string; row?: unknown };
      return NextResponse.json({
        result: "checked_in",
        kind: "rsvp",
        id: guest.id,
        name: guest.name,
        checkedInAt: guest.checked_in_at,
        row: guest.row,
      });
    }

    const { data: event, error: eventError } = await supabase
      .from("events").select("type").eq("id", eventId).maybeSingle();
    if (eventError) throw eventError;
    if (!event) return jsonError("We couldn't find that event.", 404);

    const result = await doorCheckIn(supabase, {
      orgId,
      eventId,
      eventType: String(event.type),
      kind: input.kind,
      target: input.id,
      method: input.method,
      actorId: user.id,
      pointsClient: await createServiceClient(),
    });
    return NextResponse.json(result);
  },
);
