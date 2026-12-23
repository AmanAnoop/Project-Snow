import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requestOrigin } from "@/lib/auth-providers";
import { getPublicAppOrigin } from "@/lib/supabase/public-config";

/**
 * Officer invites (migration 214): one email, one seat, works once. Only the
 * president or an owner can see or send them; the database checks this.
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "Choose a chapter." }, { status: 400 });

  const { data: allowed } = await supabase.rpc("is_org_president_or_owner", { p_org_id: orgId });
  if (allowed !== true) return NextResponse.json({ error: "Only the president or an owner can give seats." }, { status: 403 });

  const [invites, seats] = await Promise.all([
    supabase.from("org_officer_invites")
      .select("id, position_id, email, expires_at, created_at, accepted_at, revoked_at")
      .eq("org_id", orgId).order("created_at", { ascending: false }).limit(50),
    supabase.from("org_positions").select("id, key, title, sort_order").eq("org_id", orgId).order("sort_order"),
  ]);
  if (invites.error || seats.error) {
    console.error("[officer invites] read failed", (invites.error ?? seats.error)?.message);
    return NextResponse.json({ error: "Could not load officer invites. Try again." }, { status: 500 });
  }
  return NextResponse.json({ invites: invites.data, seats: seats.data });
}

/** Send one: { orgId, positionId, email, days }. Returns the link once. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = await request.json().catch(() => null) as { orgId?: string; positionId?: string; email?: string; days?: number } | null;
  if (!body?.orgId || !body.positionId || !body.email) {
    return NextResponse.json({ error: "Choose a seat and enter an email." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("create_officer_invite", {
    p_org_id: body.orgId,
    p_position_id: body.positionId,
    p_email: body.email,
    p_days: Number(body.days) || 7,
  });
  if (error) {
    const message = error.message.includes("invalid_email")
      ? "That email address does not look right."
      : error.message.includes("seat_not_found")
        ? "That seat no longer exists."
        : error.message.includes("Only an owner can invite")
          ? "Only an owner can invite someone to be an owner."
          : error.code === "42501"
            ? "Only the president or an owner can give seats."
            : "Could not create the invite. Try again.";
    if (error.code !== "42501" && !/invalid_email|seat_not_found/.test(error.message)) console.error("[officer invites] create failed", error.message);
    return NextResponse.json({ error: message }, { status: error.code === "42501" ? 403 : 400 });
  }

  const created = data as { id: string; token: string; expires_at: string; seat_title: string; email: string };
  const origin = getPublicAppOrigin(requestOrigin(request)).replace(/\/+$/, "");
  // Sending is left to the officer (copy the link): no email or text goes out
  // from here.
  return NextResponse.json({
    id: created.id,
    link: `${origin}/onboarding/officer-invite/${created.token}`,
    expiresAt: created.expires_at,
    seatTitle: created.seat_title,
    email: created.email,
  }, { status: 201 });
}

/** Take one back: ?id= */
export async function DELETE(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Choose an invite." }, { status: 400 });
  const { error } = await supabase.rpc("revoke_officer_invite", { p_invite_id: id });
  if (error) {
    if (error.code !== "42501") console.error("[officer invites] revoke failed", error.message);
    return NextResponse.json({ error: "Could not take the invite back. Try again." }, { status: error.code === "42501" ? 403 : 500 });
  }
  return NextResponse.json({ ok: true });
}
