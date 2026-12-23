import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, orgRoute, uuid } from "@/lib/api/org-route";
import { managesTravel } from "@/lib/travel-access";
import { dateKeyInZone } from "@/lib/datetime";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { starterChecklist } from "@/lib/travel-config";
import { logActivity } from "@/lib/activity";

/**
 * Create a trip from an event (or return the one already linked to it).
 * The trip takes the event's name, dates (in the chapter's time zone) and
 * place, and members going to the event are added as attending.
 */
export const POST = orgRoute(
  { body: z.object({ orgId: uuid, eventId: uuid }) },
  async ({ supabase, user, orgId, body }) => {
    if (!(await managesTravel(supabase, orgId))) return jsonError("Only trip organizers can create trips", 403);

    const { data: event } = await supabase
      .from("events")
      .select("id, org_id, title, location, address, starts_at, ends_at")
      .eq("id", body.eventId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!event) return jsonError("Event not found", 404);

    const { data: existing } = await supabase
      .from("greek_travel_trips")
      .select("*")
      .eq("org_id", orgId)
      .eq("event_id", event.id)
      .maybeSingle();
    if (existing) return NextResponse.json({ trip: existing, existing: true });

    const timeZone = await loadOrgTimeZone(supabase, orgId);
    const startDate = dateKeyInZone(String(event.starts_at), timeZone);
    let endDate = event.ends_at ? dateKeyInZone(String(event.ends_at), timeZone) : startDate;
    if (endDate < startDate) endDate = startDate;

    const { data: going } = await supabase
      .from("event_rsvps")
      .select("member_id")
      .eq("event_id", event.id)
      .eq("status", "going")
      .not("member_id", "is", null);
    const goingIds = [...new Set((going ?? []).map((r) => String(r.member_id)))];

    const { data: trip, error } = await supabase
      .from("greek_travel_trips")
      .insert({
        org_id: orgId,
        event_id: event.id,
        name: String(event.title),
        type: "other",
        destination: event.location ?? null,
        venue_name: event.location ?? null,
        address: event.address ?? null,
        start_date: startDate,
        end_date: endDate,
        estimated_attendees: goingIds.length,
        visibility: "all_members",
        status: "planning",
      })
      .select()
      .single();
    if (error || !trip) return jsonError(error?.message ?? "Couldn't create the trip", 500);

    const checklist = starterChecklist("greek", "other");
    if (checklist.length) {
      await supabase.from("greek_trip_checklist_items").insert(
        checklist.map((label, i) => ({ trip_id: trip.id, label, sort_order: i })),
      );
    }
    if (goingIds.length) {
      await supabase.from("greek_trip_rsvps").upsert(
        goingIds.map((member_id) => ({ trip_id: trip.id, member_id, status: "attending" })),
        { onConflict: "trip_id,member_id", ignoreDuplicates: true },
      );
    }

    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      entityType: "event",
      entityId: String(event.id),
      action: "trip_created",
      summary: `created the trip "${trip.name}" for this event`,
      metadata: { trip_id: trip.id },
    });

    return NextResponse.json({ trip, existing: false, attending: goingIds.length }, { status: 201 });
  },
);
