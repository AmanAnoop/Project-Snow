import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { doorCheckIn } from "@/app/api/events/checkin/door-check-in";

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
 * invited recruit in, undo a check-in, or add a walk-in guest. The database
 * decides who may (chapter officers) and handles two phones at once.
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
      const { data, error } = await supabase
        .from("event_rsvps")
        .insert({
          event_id: eventId,
          guest_name: input.name,
          status: "going",
          checked_in: true,
          checked_in_at: new Date().toISOString(),
          check_in_method: "manual",
        })
        .select("id, member_id, guest_name, status, checked_in, checked_in_at")
        .single();
      if (error) throw error;
      return NextResponse.json({ result: "checked_in", kind: "rsvp", id: data.id, name: data.guest_name, checkedInAt: data.checked_in_at, row: data });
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
    });
    return NextResponse.json(result);
  },
);
