import { dbError } from "@/lib/api/errors";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireAnyPermission, requirePermission } from "@/lib/api-org-role";
import { getProductId } from "@/lib/org-product";
import { loadTeamEligibility } from "@/lib/sports-eligibility-load";
import { computeTravelReadiness } from "@/lib/sports-travel-readiness";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ tripId: string }> },
) {
  const { tripId } = await params;
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: m } = await supabase
    .from("org_members")
    .select("role, organizations(type)")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .neq("status", "removed")
    .single();

  const orgType = String(((m?.organizations as unknown) as Record<string, unknown>)?.type ?? "");
  if (!m || getProductId(orgType) !== "sports") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: trip, error } = await supabase
    .from("sports_travel_trips")
    .select("*")
    .eq("id", tripId)
    .eq("org_id", orgId)
    .single();

  if (error || !trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });

  const [costsRes, rosterRes, team, tripChargeRes, mineRes] = await Promise.all([
    supabase.from("sports_trip_costs").select("*").eq("trip_id", tripId),
    supabase.from("sports_travel_roster").select("*, member_profiles(id, full_name, membership_status, payment_status, attendance_rate, is_unavailable)").eq("trip_id", tripId),
    loadTeamEligibility(supabase, orgId).catch((e: unknown) => ({ failed: e })),
    supabase.from("payment_items").select("id").eq("org_id", orgId).eq("trip_id", tripId).maybeSingle(),
    supabase.from("member_profiles").select("id").eq("org_id", orgId).eq("user_id", user.id).maybeSingle(),
  ]);
  const myMemberId = mineRes.data?.id as string | undefined;

  if ("failed" in team) return dbError(team.failed, { where: "travel.eligibility", fallback: "Couldn't load the trip. Try again." });
  const { players: members, pointsMin } = team;

  const roster = rosterRes.data ?? [];
  const rosterPaidCount = roster.filter((r) => String(r.payment_status ?? "") === "paid").length;
  const readiness = computeTravelReadiness({
    trip: { itinerary: trip.itinerary, itinerary_legs: trip.itinerary_legs, total_cost: trip.total_cost },
    rosterCount: roster.length,
    confirmedCount: roster.filter((r) => r.confirmed).length,
    driversCount: roster.filter((r) => r.is_driver).length,
    hotelAssignedCount: roster.filter((r) => r.hotel_assignment).length,
    rosterPaidCount,
    tripFeesPushed: Boolean(tripChargeRes.data?.id),
    members,
    pointsMin,
  });

  // Whether someone can travel, and what they still owe or miss, is for the
  // people who run the trip or its charges. A teammate gets the roster by name.
  const access = await requireAnyPermission(supabase, orgId, ["manage_travel", "manage_payments"]);
  if (access && access.status !== 403) return access;
  if (access) {
    return NextResponse.json({
      trip,
      costs: costsRes.data ?? [],
      roster: roster.map(({ member_profiles: member, payment_status, ...row }) => {
        const person = [member].flat()[0] as { id?: string; full_name?: string } | null;
        const own = person?.id !== undefined && person.id === myMemberId;
        return { ...row, payment_status: own ? payment_status : null, member_profiles: person ? { id: person.id, full_name: person.full_name } : null };
      }),
      availableMembers: [],
      readiness: { ...readiness, ineligiblePlayers: [] },
    });
  }
  return NextResponse.json({
    trip,
    costs: costsRes.data ?? [],
    roster,
    availableMembers: members.map(({ eligible: _eligible, issues: _issues, pointsTotal: _points, ...m }) => m),
    readiness,
  });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ tripId: string }> },
) {
  const { tripId } = await params;
  const body = await request.json();
  const {
    orgId, status, itinerary, itineraryLegs, packingList, mealPlan, emergencyContacts,
    destination, venueName, address, departureLocation, meetingPoint,
  } = body;
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: m } = await supabase
    .from("org_members")
    .select("organizations(type)")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .single();

  const orgType = String(((m?.organizations as unknown) as Record<string, unknown>)?.type ?? "");
  if (getProductId(orgType) !== "sports") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const denied = await requirePermission(supabase, orgId, "manage_travel");
  if (denied) return denied;

  const { data, error } = await supabase
    .from("sports_travel_trips")
    .update({
      ...(status ? { status } : {}),
      ...(itinerary !== undefined ? { itinerary } : {}),
      ...(itineraryLegs !== undefined ? { itinerary_legs: itineraryLegs } : {}),
      ...(packingList !== undefined ? { packing_list: packingList } : {}),
      ...(mealPlan !== undefined ? { meal_plan: mealPlan } : {}),
      ...(emergencyContacts !== undefined ? { emergency_contacts: emergencyContacts } : {}),
      ...(destination !== undefined ? { destination } : {}),
      ...(venueName !== undefined ? { venue_name: venueName } : {}),
      ...(address !== undefined ? { address } : {}),
      ...(departureLocation !== undefined ? { departure_location: departureLocation } : {}),
      ...(meetingPoint !== undefined ? { meeting_point: meetingPoint } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", tripId)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
