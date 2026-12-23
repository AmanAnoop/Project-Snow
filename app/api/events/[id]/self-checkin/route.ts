import { NextResponse } from "next/server";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { verifyChapterCheckInToken } from "@/lib/event-ticket-token";
import { checkEventPointGate } from "@/lib/member-points";
import { doorCheckIn } from "@/app/api/events/checkin/door-check-in";
import { logError } from "@/lib/api/errors";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: eventId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { token } = await request.json();
  if (!token) return NextResponse.json({ error: "token required" }, { status: 400 });

  if (!verifyChapterCheckInToken(String(token), eventId)) {
    return NextResponse.json({
      success: false,
      message: "This check-in code has expired. Ask an officer for a fresh QR on screen.",
    });
  }

  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, type, title, point_gate_min, point_gate_category")
    .eq("id", eventId)
    .single();

  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const { data: member } = await supabase
    .from("member_profiles")
    .select("id, full_name")
    .eq("org_id", event.org_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!member) {
    return NextResponse.json({ success: false, message: "You need to be signed in as a chapter member." });
  }

  const gate = await checkEventPointGate({
    supabase,
    orgId: event.org_id,
    memberId: member.id,
    pointGateMin: event.point_gate_min,
    pointGateCategory: event.point_gate_category,
  });

  if (!gate.allowed) {
    return NextResponse.json({ success: false, message: gate.message, revoked: true });
  }

  // The token was verified above; the check-in itself is written by the
  // server because members cannot mark themselves checked in directly. The
  // same locked step as the door (migration 150), so a double tap checks the
  // member in once and every failure is reported.
  const service = await createServiceClient();
  let result;
  try {
    result = await doorCheckIn(service, {
      orgId: event.org_id,
      eventId,
      eventType: String(event.type),
      kind: "member",
      target: member.id,
      method: "qr",
      actorId: user.id,
    });
  } catch (error) {
    logError("events.self-checkin", error);
    return NextResponse.json({ success: false, message: "Your check-in didn't save. Try again, or ask an officer to check you in." }, { status: 500 });
  }

  if (result.result === "already") {
    return NextResponse.json({
      success: true,
      alreadyCheckedIn: true,
      message: `You're already checked in to ${event.title}.`,
    });
  }

  const pointsNote = result.pointsAwarded ? ` +${result.pointsAwarded} points` : "";
  return NextResponse.json({
    success: true,
    message: `You're checked in to ${event.title}!${pointsNote}`,
    pointsAwarded: result.pointsAwarded,
  });
}
