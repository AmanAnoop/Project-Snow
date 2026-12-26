import { NextResponse } from "next/server";
import { z } from "zod";
import { fastEventsOn } from "@/app/api/events/fast-event";
import { jsonError, publicRoute } from "@/lib/api/org-route";
import { loadGuestView } from "@/lib/event-guest-reply";
import { createServiceClient } from "@/lib/supabase/server";

const id = z.string().uuid();
const CLOSED = "This event isn't taking replies by link.";

/**
 * A guest's view of an event they were sent a link to, with their own reply.
 * No account. The address appears only after an officer lets them in.
 */
export const GET = publicRoute(
  { name: "event-guest-view", limit: { limit: 60, windowMs: 60_000 }, query: z.object({ event_id: id, key: id.optional() }) },
  async ({ query }) => {
    const service = await createServiceClient();
    const view = await loadGuestView(service, query.event_id, query.key ?? null);
    if (!view || !(await fastEventsOn(service, view.orgId))) return jsonError(CLOSED, 404);
    return NextResponse.json(view.public);
  },
);

/** A guest replies Going, Maybe or Can't go. The same key changes the same reply. */
export const POST = publicRoute(
  {
    name: "event-guest-reply",
    limit: { limit: 10, windowMs: 60_000 },
    body: z.object({
      eventId: id,
      replyKey: id,
      name: z.string().trim().min(1, "Add your name.").max(80, "Use a shorter name."),
      status: z.enum(["going", "maybe", "declined"]),
    }),
  },
  async ({ body }) => {
    const service = await createServiceClient();
    const view = await loadGuestView(service, body.eventId, null);
    if (!view || !(await fastEventsOn(service, view.orgId))) return jsonError(CLOSED, 404);
    const { data, error } = await service.rpc("submit_guest_reply", {
      p_event_id: body.eventId, p_reply_key: body.replyKey, p_name: body.name, p_status: body.status,
    });
    if (error?.code === "23505") return jsonError("That reply link belongs to another event. Reload the page and try again.", 409);
    if (error) throw error;
    if (!data) return jsonError("Replies for this event are closed.", 409);
    const after = await loadGuestView(service, body.eventId, body.replyKey);
    return NextResponse.json(after?.public ?? { reply: data });
  },
);
