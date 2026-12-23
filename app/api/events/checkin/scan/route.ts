import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { can, type RoleName } from "@/lib/permissions";
import { verifyRotatingTicketToken } from "@/lib/event-ticket-token";
import { doorCheckIn } from "@/app/api/events/checkin/door-check-in";
import { logError } from "@/lib/api/errors";
import { plainError } from "@/lib/api/plain-error";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { token, orgId } = await request.json();
  if (!token || !orgId) {
    return NextResponse.json({ error: "token and orgId required" }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .neq("status", "removed")
    .maybeSingle();

  const role = String(membership?.role ?? "") as RoleName;
  if (!can(role, "manage_events")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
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

  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, type, title")
    .eq("id", verified.eventId)
    .eq("org_id", orgId)
    .single();

  if (!event) {
    return NextResponse.json({ success: false, message: "This ticket is for a different event." });
  }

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
