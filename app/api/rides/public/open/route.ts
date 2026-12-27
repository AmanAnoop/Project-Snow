import { NextResponse } from "next/server";
import { z } from "zod";
import { publicRoute } from "@/lib/api/org-route";
import { oneDoor, openRideEvent, rideDoor } from "@/lib/rides/open";
import { createServiceClient } from "@/lib/supabase/server";

/** Shows the event behind a link, a code or a member's event. It never asks for a ride. */
export const POST = publicRoute(
  { name: "ride-open", limit: { limit: 300, windowMs: 60_000 }, body: z.object(rideDoor).refine(oneDoor) },
  async ({ request, body }) => {
    const opened = await openRideEvent(request, body);
    if (opened instanceof Response) return opened;
    const { event, userId } = opened;
    // A member only has to give an address.
    let you: { name: string; phone: string | null } | null = null;
    if (body.eventId && userId) {
      const service = await createServiceClient();
      const { data } = await service.from("member_profiles").select("full_name, phone").eq("org_id", event.org_id).eq("user_id", userId).maybeSingle();
      if (data) you = { name: String(data.full_name ?? ""), phone: data.phone ? String(data.phone) : null };
    }
    const lastCall = (await (await createServiceClient()).rpc("ride_last_call_now", { p_event_id: event.event_id })).data;
    return NextResponse.json({
      eventTitle: event.event_title, pickup: event.pickup_address, lat: event.pickup_lat, lng: event.pickup_lng,
      officerPhone: event.officer_phone, lastCall: typeof lastCall === "boolean" ? lastCall : event.last_call, mostSeats: event.most_seats, you,
    }, { headers: { "Cache-Control": "no-store" } });
  },
);
