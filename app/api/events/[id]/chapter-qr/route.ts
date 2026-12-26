import { NextResponse } from "next/server";
import { requireAnyPermission } from "@/app/api/events/permission-check";
import { createClient } from "@/lib/supabase/server";
import { createChapterCheckInToken } from "@/lib/event-ticket-token";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: eventId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: event } = await supabase
    .from("events")
    .select("id, org_id, title")
    .eq("id", eventId)
    .single();

  if (!event) return NextResponse.json({ error: "Event not found" }, { status: 404 });

  const denied = await requireAnyPermission(supabase, event.org_id, ["manage_events"]);
  if (denied) return denied;

  const token = createChapterCheckInToken(eventId);
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  const checkInUrl = `${base}/events/${eventId}/self-checkin?token=${encodeURIComponent(token)}`;

  return NextResponse.json({
    token,
    checkInUrl,
    eventTitle: event.title,
    refreshMs: 5 * 60 * 1000,
  });
}
