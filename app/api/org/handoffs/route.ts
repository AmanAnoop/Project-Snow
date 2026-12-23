import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Handoff night (migration 215): seats, who holds them, the members who can
 * take them, and handoffs already confirmed. President or owner only.
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "Choose a chapter." }, { status: 400 });

  const { data: allowed } = await supabase.rpc("is_org_president_or_owner", { p_org_id: orgId });
  if (allowed !== true) return NextResponse.json({ error: "Only the president or an owner can hand off seats." }, { status: 403 });

  // The chapter's own date, the same one the database uses for seats.
  const { data: org } = await supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  let today: string;
  try {
    today = new Date().toLocaleDateString("en-CA", { timeZone: String(org?.timezone || "America/Chicago") });
  } catch {
    today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  }
  const [seats, holders, members, handoffs] = await Promise.all([
    supabase.from("org_positions").select("id, key, title, sort_order").eq("org_id", orgId).order("sort_order"),
    supabase.from("org_position_holders")
      .select("position_id, user_id, starts_on, ends_on")
      .eq("org_id", orgId).not("user_id", "is", null)
      .or(`ends_on.is.null,ends_on.gt.${today}`),
    supabase.from("member_profiles")
      .select("user_id, full_name, membership_status")
      .eq("org_id", orgId).not("user_id", "is", null)
      .in("membership_status", ["active", "new_member"]).order("full_name"),
    supabase.from("org_seat_handoffs")
      .select("id, position_id, from_user_id, to_user_id, effective_on, status, result, completed_at")
      .eq("org_id", orgId).order("created_at", { ascending: false }).limit(30),
  ]);
  const failed = seats.error ?? holders.error ?? members.error ?? handoffs.error;
  if (failed) {
    console.error("[handoffs] read failed", failed.message);
    return NextResponse.json({ error: "Could not load seats. Try again." }, { status: 500 });
  }
  return NextResponse.json({ seats: seats.data, holders: holders.data, members: members.data, handoffs: handoffs.data });
}

/** Confirm: { orgId, positionId, toUserId, effectiveOn, fromUserId? }. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = await request.json().catch(() => null) as {
    orgId?: string; positionId?: string; toUserId?: string; effectiveOn?: string; fromUserId?: string | null;
  } | null;
  if (!body?.orgId || !body.positionId || !body.toUserId || !/^\d{4}-\d{2}-\d{2}$/.test(String(body.effectiveOn))) {
    return NextResponse.json({ error: "Choose a seat, the next person and a date." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("schedule_seat_handoff", {
    p_org_id: body.orgId,
    p_position_id: body.positionId,
    p_to_user_id: body.toUserId,
    p_effective_on: body.effectiveOn,
    p_from_user_id: body.fromUserId || null,
  });
  if (error) {
    const known: Array<[string, string]> = [
      ["handoff_already_scheduled", "This seat already has a handoff waiting. Cancel it first."],
      ["handoff_not_member", "That person is not an active member."],
      ["handoff_bad_date", "Pick a date within the next year."],
      ["seat_not_found", "That seat no longer exists."],
      ["owner seat", "Only an owner can hand off the owner seat."],
      ["handoff_would_leave_no_owner", "The chapter would be left without an owner. Hand the owner seat to someone else first."],
    ];
    const match = known.find(([key]) => error.message.includes(key));
    if (!match && error.code !== "42501") console.error("[handoffs] schedule failed", error.message);
    return NextResponse.json(
      { error: match?.[1] ?? (error.code === "42501" ? "Only the president or an owner can hand off seats." : "Could not save the handoff. Nothing was changed.") },
      { status: error.code === "42501" ? 403 : 400 },
    );
  }
  return NextResponse.json(data, { status: 201 });
}

/** Cancel a waiting handoff: ?id= */
export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Choose a handoff." }, { status: 400 });
  const { error } = await supabase.rpc("cancel_seat_handoff", { p_handoff_id: id });
  if (error) {
    if (error.code !== "42501") console.error("[handoffs] cancel failed", error.message);
    return NextResponse.json({ error: "Could not cancel the handoff. Try again." }, { status: error.code === "42501" ? 403 : 500 });
  }
  return NextResponse.json({ ok: true });
}
