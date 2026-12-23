import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { dbError } from "@/lib/api/errors";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const eventId = searchParams.get("event_id");
  const orgId = searchParams.get("org_id");
  if (!eventId || !orgId) {
    return NextResponse.json({ error: "event_id and org_id required" }, { status: 400 });
  }

  const { data: profile } = await supabase
    .from("member_profiles")
    .select("id")
    .eq("user_id", user.id)
    .eq("org_id", orgId)
    .maybeSingle();

  if (!profile) return NextResponse.json({ status: null });

  const { data: rsvp } = await supabase
    .from("event_rsvps")
    .select("id, status, waitlisted_at, created_at")
    .eq("event_id", eventId)
    .eq("member_id", profile.id)
    .maybeSingle();

  // Place in line for someone on the waitlist (earliest to join goes first).
  let place: number | null = null;
  if (rsvp?.status === "waitlist") {
    const since = String(rsvp.waitlisted_at ?? rsvp.created_at);
    const { count } = await supabase
      .from("event_rsvps")
      .select("id", { count: "exact", head: true })
      .eq("event_id", eventId)
      .eq("status", "waitlist")
      .lt("waitlisted_at", since);
    place = (count ?? 0) + 1;
  }

  return NextResponse.json({ status: rsvp?.status ?? null, memberId: profile.id, place });
}

const rsvpBody = z.object({
  eventId: z.string().uuid(),
  status: z.enum(["going", "maybe", "not_going"]),
});

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Your session has ended. Sign in again." }, { status: 401 });

  const parsed = rsvpBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Choose going, maybe or can't go." }, { status: 400 });
  }

  // Capacity and the waitlist are decided by the database while the event is
  // locked (migration 152). Anything the browser says about capacity or how
  // many are going is ignored.
  const { data, error } = await supabase.rpc("event_rsvp_set", {
    p_event_id: parsed.data.eventId,
    p_status: parsed.data.status,
  });
  if (error) return dbError(error, { where: "events.rsvp", fallback: "Couldn't save your RSVP. Try again." });
  const saved = data as { status: string; waitlisted: boolean; place: number | null };
  return NextResponse.json({ status: saved.status, waitlisted: saved.waitlisted, place: saved.place });
}
