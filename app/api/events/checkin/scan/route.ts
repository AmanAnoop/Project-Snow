import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { requireEventPermission, requirePermission } from "@/lib/api-org-role";
import { verifyRotatingTicketToken } from "@/lib/event-ticket-token";
import { doorCheckIn } from "@/app/api/events/checkin/door-check-in";
import { logError } from "@/lib/api/errors";
import { plainError } from "@/lib/api/plain-error";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { token, orgId, eventId } = await request.json();
  if (!token || !orgId) {
    return NextResponse.json({ error: "token and orgId required" }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from("org_members")
    .select("id")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();
  if (!membership) {
    return NextResponse.json({ error: "You don't have permission to do this." }, { status: 403 });
  }

  // Before reading the ticket, make sure this person works a door here at
  // all: a seat with scan_tickets, or live one-night door access for an event
  // in this chapter. The exact event is checked once the ticket is read.
  const orgDenied = await requirePermission(supabase, orgId, "scan_tickets");
  if (orgDenied) {
    const { data: grant, error: grantError } = await supabase
      .from("event_access_grants")
      .select("event_id")
      .eq("org_id", orgId)
      .eq("user_id", user.id)
      .eq("permission", "scan_tickets")
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .limit(1)
      .maybeSingle();
    if (grantError) {
      logError("events.checkin.scan.access", grantError);
      return NextResponse.json({ error: "Couldn't check your access. Try again." }, { status: 503 });
    }
    if (!grant) return orgDenied;
  }

  const verified = verifyRotatingTicketToken(String(token));
  if (!verified.valid || !verified.userId || !verified.eventId) {
    return NextResponse.json({
      success: false,
      reason: verified.reason === "expired" ? "expired" : "invalid",
      message: verified.reason === "expired"
        ? "That ticket has expired — ask them to show a fresh code."
        : "That code didn't scan. Try again or check them in by name.",
    });
  }

  // A ticket for tonight's other event is not a ticket for this door.
  if (eventId && eventId !== verified.eventId) {
    return NextResponse.json({ success: false, message: "This ticket is for a different event." });
  }

  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, type, title")
    .eq("id", verified.eventId)
    .eq("org_id", orgId)
    .single();

  if (!event) {
    return NextResponse.json({ success: false, message: "This ticket is for a different event." });
  }

  // Door access for this event only: a seat with scan_tickets, or one-night
  // door access the President or owner gave for this event.
  const denied = await requireEventPermission(supabase, event.id, "scan_tickets");
  if (denied) return denied;

  const { data: member } = await supabase
    .from("member_profiles")
    .select("id, full_name, profile_photo_url, user_id")
    .eq("user_id", verified.userId)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!member) {
    return NextResponse.json({ success: false, message: "Member not found in this chapter." });
  }

  // One locked database step (migration 150): a second phone scanning the
  // same ticket is told when the member was checked in, and every failure is
  // reported instead of showing a green screen.
  let result;
  try {
    result = await doorCheckIn(supabase, {
      orgId,
      eventId: verified.eventId,
      eventType: String(event.type),
      kind: "member",
      target: member.id,
      method: "rotating_ticket",
      actorId: user.id,
      pointsClient: await createServiceClient(),
    });
  } catch (error) {
    logError("events.checkin.scan", error);
    const plain = plainError(error, "The check-in didn't save. Try again or check them in by name.");
    return NextResponse.json({ success: false, message: plain.message }, { status: plain.status });
  }

  return NextResponse.json({
    success: true,
    alreadyCheckedIn: result.result === "already",
    checkedInAt: result.checkedInAt,
    memberName: member.full_name,
    memberPhotoUrl: member.profile_photo_url,
    pointsAwarded: result.pointsAwarded,
    eventTitle: event.title,
  });
}
