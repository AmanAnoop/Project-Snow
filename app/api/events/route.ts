import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveEventCoverUrl } from "@/lib/event-cover";
import { applyEventBlueprint } from "@/lib/event-hub";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { riskTier } from "@/lib/risk-model";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const orgId = searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("events")
    .select("*, event_rsvps(count)")
    .eq("org_id", orgId)
    .order("starts_at");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const {
    orgId, title, type, description, location, address, startsAt, endsAt,
    rsvpEnabled, rsvpLimit, waitlistEnabled, showGuestList, alcohol,
    riskLevel, budgetAmount, dresscode, playlistUrl, theme, isPrivate,
    coverImageUrl, isPointOpportunity, pointValue, pointCategory,
    expectedAttendance, offCampus,
  } = body;

  const attendance = expectedAttendance != null && expectedAttendance !== "" ? Math.max(0, Math.round(Number(expectedAttendance) || 0)) : null;
  // The risk tier comes from what the event involves, not a hand-picked level.
  const tier = riskTier({
    eventType: String(type ?? "other"),
    alcohol: Boolean(alcohol),
    offCampus: Boolean(offCampus),
    expectedAttendance: attendance ?? 0,
  });

  let resolvedCover = coverImageUrl ?? null;
  if (!resolvedCover && (location || address)) {
    resolvedCover = await resolveEventCoverUrl({ venue: location, address });
  }

  const { data, error } = await supabase.from("events").insert({
    org_id: orgId,
    created_by: user.id,
    title,
    type: type ?? "other",
    description,
    location,
    address: address ?? null,
    starts_at: startsAt,
    ends_at: endsAt,
    rsvp_enabled: rsvpEnabled ?? true,
    rsvp_limit: rsvpLimit,
    waitlist_enabled: waitlistEnabled ?? false,
    show_guest_list: showGuestList ?? false,
    alcohol: alcohol ?? false,
    risk_level: tier === "high" ? "high" : (riskLevel ?? "low"),
    expected_attendance: attendance,
    off_campus: Boolean(offCampus),
    budget_amount: budgetAmount,
    dress_code: dresscode,
    playlist_url: playlistUrl,
    theme,
    is_private: isPrivate ?? false,
    cover_image_url: resolvedCover,
    status: "upcoming",
    is_point_opportunity: Boolean(isPointOpportunity),
    point_value: pointValue != null ? Number(pointValue) : null,
    point_category: pointCategory ?? null,
  }).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await supabase.from("audit_logs").insert({
    org_id: orgId,
    actor_id: user.id,
    action: "event_created",
    resource_type: "events",
    resource_id: data.id,
    metadata: { title, type, risk_level: riskLevel },
  });

  // Risk checklist, tasks, forms and budget for this kind of event.
  let blueprint: Awaited<ReturnType<typeof applyEventBlueprint>> | null = null;
  // Events held for risk approval are drafts too, and they need their plan most.
  if (data.status !== "draft" || data.awaiting_risk_approval) {
    blueprint = await applyEventBlueprint(supabase, data, {
      actorId: user.id,
      timeZone: await loadOrgTimeZone(supabase, orgId),
    });
  }

  return NextResponse.json(
    {
      ...data,
      heldForApproval: Boolean(data.awaiting_risk_approval),
      blueprint: blueprint ? { tier: blueprint.blueprint.tier, created: blueprint.created, errors: blueprint.errors } : null,
    },
    { status: 201 },
  );
}
