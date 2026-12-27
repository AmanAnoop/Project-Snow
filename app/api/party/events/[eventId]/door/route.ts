import { NextResponse } from "next/server";
import { z } from "zod";
import { orgRoute, uuid } from "@/lib/api/org-route";
import { requireEventPermission } from "@/lib/api-org-role";
import { hashPass } from "@/lib/party/pass";
import { partyEvent } from "@/lib/party/route";

const NO_STORE = { "Cache-Control": "no-store" };
const kind = z.enum(["member", "guest", "recruit", "rsvp"]);
const override = z.string().trim().min(1).max(300).optional();
const step = z.discriminatedUnion("action", [
  z.object({ action: z.literal("admit"), kind, id: uuid, clientKey: uuid, override }),
  z.object({ action: z.literal("pass"), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), clientKey: uuid, override }),
  z.object({ action: z.literal("walk_in"), name: z.string().trim().min(1, "Type the guest's name.").max(120), clientKey: uuid, override }),
  z.object({ action: z.literal("leave"), kind, id: uuid, clientKey: uuid }),
  z.object({ action: z.literal("turn_away"), kind, id: uuid, clientKey: uuid, reason: z.string().trim().min(1, "Say why, in a few words.").max(300) }),
  z.object({ action: z.literal("undo"), logId: uuid, clientKey: uuid }),
  z.object({ action: z.literal("id_checked"), logId: uuid, clientKey: uuid }),
]);

/** Who is on the list and how they stand, or only the count. Names only: no phone, email or reason. */
export const GET = orgRoute({ ...partyEvent, query: z.object({ only: z.enum(["count"]).optional() }) }, async ({ supabase, params, query }) => {
  const denied = await requireEventPermission(supabase, params.eventId, "scan_tickets");
  if (denied) return denied;
  const { data, error } = await supabase.rpc(query.only ? "event_occupancy" : "door_list", { p_event_id: params.eventId });
  if (error) throw error;
  return NextResponse.json(data, { headers: NO_STORE });
});

/** One step at the door. The database does it under the event's lock and answers with the new count. */
export const POST = orgRoute({ ...partyEvent, body: step }, async ({ supabase, params, body }) => {
  const denied = await requireEventPermission(supabase, params.eventId, "scan_tickets");
  if (denied) return denied;
  const at = { p_event_id: params.eventId, p_client_key: body.clientKey };
  const [fn, args]: [string, Record<string, unknown>] =
    body.action === "admit" ? ["door_admit", { ...at, p_kind: body.kind, p_target: body.id, p_override: body.override ?? null }]
    : body.action === "pass" ? ["door_admit", { ...at, p_kind: "pass", p_target: null, p_pass_hash: hashPass(body.token), p_override: body.override ?? null, p_method: "qr" }]
    : body.action === "walk_in" ? ["door_walk_in", { ...at, p_name: body.name, p_override: body.override ?? null }]
    : body.action === "leave" ? ["door_leave", { ...at, p_kind: body.kind, p_target: body.id }]
    : body.action === "turn_away" ? ["door_turn_away", { ...at, p_kind: body.kind, p_target: body.id, p_reason: body.reason }]
    : body.action === "id_checked" ? ["door_mark_id", { p_event_id: params.eventId, p_log_id: body.logId }]
    : ["door_undo", { ...at, p_log_id: body.logId }];
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return NextResponse.json(data, { headers: NO_STORE });
});
