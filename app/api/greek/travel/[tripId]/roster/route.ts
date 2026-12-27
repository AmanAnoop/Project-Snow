import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getMemberRole } from "@/lib/api-org-role";
import { managesTravel } from "@/lib/travel-access";
import { confirmProblem } from "@/lib/trip-waivers";
import { logActivity } from "@/lib/activity";

const RSVP_STATUSES = new Set(["attending", "not_attending", "no_response"]);

export async function POST(
  request: Request,
  { params }: { params: Promise<{ tripId: string }> },
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tripId } = await params;
  const { orgId, action, memberId, status, dietaryNotes } = await request.json();
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const role = await getMemberRole(supabase, user.id, orgId);
  if (!role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const manager = await managesTravel(supabase, orgId);

  const { data: trip } = await supabase
    .from("greek_travel_trips")
    .select("id, name, waiver_form_id")
    .eq("id", tripId)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!trip) return NextResponse.json({ error: "Trip not found" }, { status: 404 });

  if (action === "invite_all") {
    if (!manager) return NextResponse.json({ error: "Only trip organizers can invite the chapter" }, { status: 403 });
    const { data: members } = await supabase
      .from("member_profiles")
      .select("id")
      .eq("org_id", orgId)
      .eq("membership_status", "active");

    const rows = (members ?? []).map((m) => ({
      trip_id: tripId,
      member_id: m.id,
      status: "no_response",
    }));

    if (rows.length) {
      await supabase.from("greek_trip_rsvps").upsert(rows, { onConflict: "trip_id,member_id", ignoreDuplicates: true });
    }
    return NextResponse.json({ invited: rows.length });
  }

  if (!memberId) return NextResponse.json({ error: "memberId required" }, { status: 400 });

  // Members change only their own RSVP; organizers change anyone's.
  if (!manager) {
    const { data: self } = await supabase
      .from("member_profiles")
      .select("id")
      .eq("org_id", orgId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!self || String(self.id) !== String(memberId)) {
      return NextResponse.json({ error: "You can only change your own RSVP" }, { status: 403 });
    }
  }

  if (action === "rsvp") {
    const next = status ?? "no_response";
    if (!RSVP_STATUSES.has(next)) return NextResponse.json({ error: "Unknown RSVP status" }, { status: 400 });
    const { data, error } = await supabase
      .from("greek_trip_rsvps")
      .upsert({
        trip_id: tripId,
        member_id: memberId,
        status: next,
        dietary_notes: dietaryNotes ?? null,
      }, { onConflict: "trip_id,member_id" })
      .select()
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(data);
  }

  if (action === "confirm" || action === "unconfirm") {
    if (!manager) return NextResponse.json({ error: "Only trip organizers can confirm attendees" }, { status: 403 });
    const { data: rsvp } = await supabase
      .from("greek_trip_rsvps")
      .select("id, status, member:member_id(full_name)")
      .eq("trip_id", tripId)
      .eq("member_id", memberId)
      .maybeSingle();
    if (!rsvp) return NextResponse.json({ error: "This member isn't on the trip roster" }, { status: 404 });

    if (action === "confirm") {
      let signed = false;
      if (trip.waiver_form_id) {
        const { data: resp } = await supabase
          .from("form_responses")
          .select("id")
          .eq("form_id", trip.waiver_form_id)
          .eq("member_id", memberId)
          .is("superseded_at", null)
          .limit(1);
        signed = (resp ?? []).length > 0;
      }
      const problem = confirmProblem({ status: String(rsvp.status), waiverFormId: trip.waiver_form_id, signed });
      if (problem) return NextResponse.json({ error: problem }, { status: 409 });
    }

    const { data, error } = await supabase
      .from("greek_trip_rsvps")
      .update(action === "confirm"
        ? { confirmed_at: new Date().toISOString(), confirmed_by: user.id }
        : { confirmed_at: null, confirmed_by: null })
      .eq("id", rsvp.id)
      .select()
      .single();
    // The database refuses an unsigned waiver too (migration 088); show its reason.
    if (error) return NextResponse.json({ error: error.message }, { status: 409 });

    const m = rsvp.member as { full_name?: string } | { full_name?: string }[] | null;
    const name = (Array.isArray(m) ? m[0]?.full_name : m?.full_name) ?? "a member";
    await logActivity(supabase, {
      orgId,
      actorId: user.id,
      entityType: "trip",
      entityId: tripId,
      action: action === "confirm" ? "attendee_confirmed" : "attendee_unconfirmed",
      summary: action === "confirm" ? `confirmed ${name} for the trip` : `removed ${name}'s confirmation`,
    });
    return NextResponse.json(data);
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
