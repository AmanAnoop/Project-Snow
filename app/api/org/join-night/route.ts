import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Join night for roster officers: the current links, people waiting for
 * approval, and unclaimed roster entries to match them to. Access is checked
 * in the database (is_roster_editor, migrations 212 and 213).
 */
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "Choose a chapter." }, { status: 400 });

  const { data: allowed } = await supabase.rpc("is_roster_editor", { p_org_id: orgId });
  if (allowed !== true) return NextResponse.json({ error: "Only officers who manage the roster can run join night." }, { status: 403 });

  const [links, requests, unclaimed] = await Promise.all([
    supabase.from("org_join_links")
      .select("id, token, label, expires_at, disabled_at, created_at, joined_count, requested_count")
      .eq("org_id", orgId).order("created_at", { ascending: false }).limit(10),
    supabase.from("org_join_requests")
      .select("id, full_name, email, status, created_at")
      .eq("org_id", orgId).eq("status", "pending").order("created_at"),
    supabase.from("member_profiles")
      .select("id, full_name, email")
      .eq("org_id", orgId).is("user_id", null).neq("membership_status", "removed").order("full_name"),
  ]);
  const failed = links.error ?? requests.error ?? unclaimed.error;
  if (failed) {
    console.error("[join night] read failed", failed.message);
    return NextResponse.json({ error: "Could not load join night. Try again." }, { status: 500 });
  }
  return NextResponse.json({ links: links.data, requests: requests.data, unclaimed: unclaimed.data });
}

/** Start a link: { orgId, hours, label }. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = await request.json().catch(() => null) as { orgId?: string; hours?: number; label?: string } | null;
  if (!body?.orgId) return NextResponse.json({ error: "Choose a chapter." }, { status: 400 });

  const { data, error } = await supabase.rpc("create_join_link", {
    p_org_id: body.orgId,
    p_hours: Number(body.hours) || 6,
    p_label: body.label ?? null,
  });
  if (error) {
    if (error.code !== "42501") console.error("[join night] create failed", error.message);
    return NextResponse.json(
      { error: error.code === "42501" ? "Only officers who manage the roster can start join night." : "Could not start join night. Try again." },
      { status: error.code === "42501" ? 403 : 500 },
    );
  }
  return NextResponse.json(data, { status: 201 });
}

/** The off switch: { linkId }. */
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const body = await request.json().catch(() => null) as { linkId?: string } | null;
  if (!body?.linkId) return NextResponse.json({ error: "Choose a code to turn off." }, { status: 400 });

  const { error } = await supabase.rpc("disable_join_link", { p_link_id: body.linkId });
  if (error) {
    if (error.code !== "42501") console.error("[join night] disable failed", error.message);
    return NextResponse.json({ error: "Could not turn the code off. Try again." }, { status: error.code === "42501" ? 403 : 500 });
  }
  return NextResponse.json({ ok: true });
}
