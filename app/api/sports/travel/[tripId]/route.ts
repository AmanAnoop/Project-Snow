import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireAnyPermission, requirePermission } from "@/lib/api-org-role";
import { getProductId } from "@/lib/org-product";
import { getPointsEligibilityMin } from "@/lib/attendance-points";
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

  const [costsRes, rosterRes, membersRes, waiversRes, pointsRes, pointsMin, tripChargeRes, mineRes] = await Promise.all([
    supabase.from("sports_trip_costs").select("*").eq("trip_id", tripId),
    supabase.from("sports_travel_roster").select("*, member_profiles(id, full_name, membership_status, payment_status, attendance_rate, is_unavailable)").eq("trip_id", tripId),
    supabase.from("member_profiles").select("id, full_name, membership_status, payment_status, attendance_rate, is_unavailable").eq("org_id", orgId).eq("membership_status", "active"),
    supabase.from("sports_waivers").select("member_id, waiver_type, status").eq("org_id", orgId).eq("status", "completed"),
    supabase.from("member_point_entries").select("member_id, points, entry_type").eq("org_id", orgId),
    getPointsEligibilityMin(supabase, orgId),
    supabase.from("payment_items").select("id").eq("org_id", orgId).eq("trip_id", tripId).maybeSingle(),
    supabase.from("member_profiles").select("id").eq("org_id", orgId).eq("user_id", user.id).maybeSingle(),
  ]);
  const myMemberId = mineRes.data?.id as string | undefined;

  const pointsByMember = new Map<string, number>();
  for (const row of pointsRes.data ?? []) {
    const mid = String(row.member_id);
    const pts = Number(row.points ?? 0);
    const delta = row.entry_type === "deduction" ? -pts : pts;
    pointsByMember.set(mid, (pointsByMember.get(mid) ?? 0) + delta);
  }

  const waiversByMember = new Map<string, string[]>();
  for (const w of waiversRes.data ?? []) {
    const mid = String(w.member_id);
    if (!waiversByMember.has(mid)) waiversByMember.set(mid, []);
    waiversByMember.get(mid)!.push(String(w.waiver_type));
  }

  const members = (membersRes.data ?? []).map((mem) => ({
    ...mem,
    completedWaiverTypes: waiversByMember.get(String(mem.id)) ?? [],
  }));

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
    members: members.map((mem) => ({
      id: String(mem.id),
      full_name: String(mem.full_name),
      membership_status: String(mem.membership_status),
      payment_status: String(mem.payment_status),
      attendance_rate: Number(mem.attendance_rate ?? 0),
      is_unavailable: Boolean(mem.is_unavailable),
      completedWaiverTypes: waiversByMember.get(String(mem.id)) ?? [],
      pointsTotal: pointsByMember.get(String(mem.id)) ?? 0,
    })),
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
    availableMembers: members,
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
