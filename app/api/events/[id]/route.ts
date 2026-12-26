import { NextResponse } from "next/server";
import { requireAnyPermission } from "@/app/api/events/permission-check";
import { createClient } from "@/lib/supabase/server";
import { applyEventBlueprint } from "@/lib/event-hub";
import { loadOrgTimeZone } from "@/lib/org-time-zone";
import { parseSuggestedPrice } from "@/lib/event-price";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const { orgId } = body;
  if (!orgId) return NextResponse.json({ error: "orgId required" }, { status: 400 });

  const denied = await requireAnyPermission(supabase, orgId, ["manage_events"]);
  if (denied) return denied;

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  const fields: Record<string, string> = {
    title: "title",
    type: "type",
    description: "description",
    location: "location",
    address: "address",
    startsAt: "starts_at",
    endsAt: "ends_at",
    dresscode: "dress_code",
    playlistUrl: "playlist_url",
    theme: "theme",
    riskLevel: "risk_level",
    status: "status",
  };

  for (const [key, col] of Object.entries(fields)) {
    if (body[key] !== undefined) updates[col] = body[key];
  }

  if (body.rsvpEnabled !== undefined) updates.rsvp_enabled = body.rsvpEnabled;
  if (body.rsvpLimit !== undefined) updates.rsvp_limit = body.rsvpLimit;
  if (body.waitlistEnabled !== undefined) updates.waitlist_enabled = body.waitlistEnabled;
  if (body.showGuestList !== undefined) updates.show_guest_list = body.showGuestList;
  if (body.alcohol !== undefined) updates.alcohol = body.alcohol;
  if (body.offCampus !== undefined) updates.off_campus = Boolean(body.offCampus);
  if (body.expectedAttendance !== undefined) {
    updates.expected_attendance =
      body.expectedAttendance === null || body.expectedAttendance === ""
        ? null
        : Math.max(0, Math.round(Number(body.expectedAttendance) || 0));
  }
  if (body.budgetAmount !== undefined) updates.budget_amount = body.budgetAmount;
  if (body.suggestedPrice !== undefined) {
    const price = parseSuggestedPrice(body.suggestedPrice);
    if (!price.ok) return NextResponse.json({ error: price.error }, { status: 400 });
    updates.suggested_price = price.value;
  }
  if (body.isPrivate !== undefined) updates.is_private = body.isPrivate;
  if (body.coverImageUrl !== undefined) updates.cover_image_url = body.coverImageUrl;
  if (body.isPointOpportunity !== undefined) updates.is_point_opportunity = body.isPointOpportunity;
  if (body.pointValue !== undefined) updates.point_value = body.pointValue;
  if (body.pointCategory !== undefined) updates.point_category = body.pointCategory;
  if (body.pointGateMin !== undefined) updates.point_gate_min = body.pointGateMin;
  if (body.pointGateCategory !== undefined) updates.point_gate_category = body.pointGateCategory;

  if (Object.keys(updates).length <= 1) {
    return NextResponse.json({ error: "No updates" }, { status: 400 });
  }

  const { data: before } = await supabase
    .from("events")
    .select("alcohol, off_campus, expected_attendance, type")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();

  const { data, error } = await supabase
    .from("events")
    .update(updates)
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // What the event involves changed: top up its plan (new risk sections,
  // tasks, forms) and its risk tier. New required items reopen an approval.
  const riskInputsChanged = (["alcohol", "off_campus", "expected_attendance", "type"] as const).some(
    (k) => k in updates && (before as Record<string, unknown> | null)?.[k] !== (data as Record<string, unknown>)[k],
  );
  let blueprint: Awaited<ReturnType<typeof applyEventBlueprint>> | null = null;
  if (riskInputsChanged) {
    blueprint = await applyEventBlueprint(supabase, data, {
      actorId: user.id,
      timeZone: await loadOrgTimeZone(supabase, orgId),
    });
  }

  const askedToPublish = body.status !== undefined && body.status !== "draft" && body.status !== "cancelled";
  return NextResponse.json({
    ...data,
    heldForApproval: Boolean(data.awaiting_risk_approval),
    message: data.awaiting_risk_approval && (askedToPublish || riskInputsChanged)
      ? "This event needs risk approval, so it stays a draft until its checklist is approved."
      : undefined,
    blueprint: blueprint ? { tier: blueprint.blueprint.tier, created: blueprint.created, errors: blueprint.errors } : null,
  });
}
