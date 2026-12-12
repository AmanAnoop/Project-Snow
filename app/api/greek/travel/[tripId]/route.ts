import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getMemberRole } from "@/lib/api-org-role";
import { canManageTrip } from "@/lib/travel-access";
import { logActivity } from "@/lib/activity";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ tripId: string }> },
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tripId } = await params;
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data: trip, error } = await supabase
    .from("greek_travel_trips")
    .select("*")
    .eq("id", tripId)
    .eq("org_id", orgId)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });

  const [rsvps, legs, budget, checklist, documents, members] = await Promise.all([
    supabase.from("greek_trip_rsvps").select("*, member:member_id(id, full_name, profile_photo_url, user_id)").eq("trip_id", tripId),
    supabase.from("greek_trip_itinerary_legs").select("*").eq("trip_id", tripId).order("day").order("sort_order"),
    supabase.from("greek_trip_budget_items").select("*, payer:paid_by(full_name)").eq("trip_id", tripId),
    supabase.from("greek_trip_checklist_items").select("*").eq("trip_id", tripId).order("sort_order"),
    supabase.from("greek_trip_documents").select("*").eq("trip_id", tripId).order("created_at", { ascending: false }),
    supabase.from("member_profiles").select("id, full_name, user_id").eq("org_id", orgId).eq("membership_status", "active"),
  ]);

  // Linked event, waiver and who signed it, seating. Missing tables (before
  // migration 088) just come back empty.
  const waiverFormId = (trip as { waiver_form_id?: string | null }).waiver_form_id ?? null;
  const [event, waiver, waiverSigned, drivers, riders, formOptions, eventOptions] = await Promise.all([
    trip.event_id
      ? supabase.from("events").select("id, title, starts_at, ends_at, location").eq("id", trip.event_id).maybeSingle()
      : Promise.resolve({ data: null }),
    waiverFormId
      ? supabase.from("forms").select("id, title, due_date").eq("id", waiverFormId).maybeSingle()
      : Promise.resolve({ data: null }),
    waiverFormId
      ? supabase.from("form_responses").select("member_id").eq("form_id", waiverFormId)
      : Promise.resolve({ data: [] as Array<{ member_id: string | null }> }),
    supabase.from("greek_trip_drivers").select("id, member_id, seats, vehicle, notes").eq("trip_id", tripId).order("created_at"),
    supabase.from("greek_trip_riders").select("id, member_id, driver_id").eq("trip_id", tripId),
    supabase.from("forms").select("id, title, type").eq("org_id", orgId).order("created_at", { ascending: false }).limit(100),
    supabase.from("events").select("id, title, starts_at").eq("org_id", orgId)
      .gte("starts_at", new Date(Date.now() - 30 * 86_400_000).toISOString())
      .order("starts_at").limit(100),
  ]);

  return NextResponse.json({
    trip,
    event: event.data ?? null,
    waiver: waiver.data ?? null,
    waiverSignedMemberIds: [...new Set((waiverSigned.data ?? []).map((r) => r.member_id).filter(Boolean))],
    drivers: drivers.data ?? [],
    riders: riders.data ?? [],
    formOptions: formOptions.data ?? [],
    eventOptions: eventOptions.data ?? [],
    rsvps: rsvps.data ?? [],
    legs: legs.data ?? [],
    budget: budget.data ?? [],
    checklist: checklist.data ?? [],
    documents: documents.data ?? [],
    members: members.data ?? [],
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ tripId: string }> },
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tripId } = await params;
  const {
    orgId, status, name, type, destination, departureLocation, venueName, address, meetingPoint,
    startDate, endDate, estimatedAttendees, visibility, costPerMember, totalBudget,
    eventId, waiverFormId,
  } = await request.json();
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const linking = eventId !== undefined || waiverFormId !== undefined;
  if (linking) {
    const role = await getMemberRole(supabase, user.id, orgId);
    if (!canManageTrip(role)) {
      return NextResponse.json({ error: "Only trip organizers can change the linked event or waiver" }, { status: 403 });
    }
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (status) patch.status = status;
  if (name) patch.name = name;
  if (type) patch.type = type;
  if (destination !== undefined) patch.destination = destination;
  if (departureLocation !== undefined) patch.departure_location = departureLocation;
  if (venueName !== undefined) patch.venue_name = venueName;
  if (address !== undefined) patch.address = address;
  if (meetingPoint !== undefined) patch.meeting_point = meetingPoint;
  if (costPerMember !== undefined) patch.cost_per_member = costPerMember;
  if (totalBudget !== undefined) patch.total_budget = totalBudget;
  if (startDate) patch.start_date = startDate;
  if (endDate) patch.end_date = endDate;
  if (estimatedAttendees !== undefined) patch.estimated_attendees = estimatedAttendees;
  if (visibility) patch.visibility = visibility;
  if (eventId !== undefined) {
    if (eventId) {
      const { data: ev } = await supabase.from("events").select("id").eq("id", eventId).eq("org_id", orgId).maybeSingle();
      if (!ev) return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }
    patch.event_id = eventId || null;
  }
  if (waiverFormId !== undefined) {
    if (waiverFormId) {
      const { data: f } = await supabase.from("forms").select("id").eq("id", waiverFormId).eq("org_id", orgId).maybeSingle();
      if (!f) return NextResponse.json({ error: "Form not found" }, { status: 404 });
    }
    patch.waiver_form_id = waiverFormId || null;
  }

  const { data, error } = await supabase
    .from("greek_travel_trips")
    .update(patch)
    .eq("id", tripId)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (linking) {
    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      entityType: "trip",
      entityId: tripId,
      action: waiverFormId !== undefined ? "waiver_set" : "event_linked",
      summary: waiverFormId !== undefined
        ? (waiverFormId ? "set the trip waiver" : "removed the trip waiver")
        : (eventId ? "linked the trip to an event" : "unlinked the trip from its event"),
    });
  }
  return NextResponse.json(data);
}
