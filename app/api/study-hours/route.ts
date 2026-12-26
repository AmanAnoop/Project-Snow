import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getMemberRole, requirePermission } from "@/lib/api-org-role";
import { canVerifySession } from "@/lib/study-hours";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const { data, error } = await supabase
    .from("study_hours")
    .select("*, member_profiles(id, full_name, user_id)")
    .eq("org_id", orgId)
    .order("session_date", { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, memberId, sessionDate, location, hours, notes } = await request.json();
  if (!orgId || !memberId || !sessionDate || !hours) {
    return NextResponse.json({ error: "orgId, memberId, sessionDate, and hours required" }, { status: 400 });
  }

  if (!(await getMemberRole(supabase, user.id, orgId))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const notOfficer = await requirePermission(supabase, orgId, "edit_roster");

  const { data: selfMember } = await supabase
    .from("member_profiles")
    .select("id")
    .eq("org_id", orgId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (notOfficer && String(selfMember?.id) !== String(memberId)) return notOfficer;

  // Officers' entries for others count as verified; nobody verifies their own.
  const ownSession = String(selfMember?.id) === String(memberId);
  const autoVerify = !notOfficer && !ownSession;

  const { data, error } = await supabase.from("study_hours").insert({
    org_id: orgId,
    member_id: memberId,
    session_date: sessionDate,
    location: location || null,
    hours: Number(hours),
    notes: notes || null,
    verified_by: autoVerify ? user.id : null,
    verified_at: autoVerify ? new Date().toISOString() : null,
  }).select().single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, orgId, verify } = await request.json();
  if (!id || !orgId) return NextResponse.json({ error: "id and orgId required" }, { status: 400 });

  const denied = await requirePermission(supabase, orgId, "edit_roster");
  if (denied) return denied;

  const { data: session } = await supabase
    .from("study_hours")
    .select("id, member_profiles(user_id)")
    .eq("id", id)
    .eq("org_id", orgId)
    .maybeSingle();
  if (!session) return NextResponse.json({ error: "Session not found" }, { status: 404 });
  const mp = session.member_profiles as { user_id?: string | null } | { user_id?: string | null }[] | null;
  const ownerUserId = (Array.isArray(mp) ? mp[0]?.user_id : mp?.user_id) ?? null;
  if (!canVerifySession({ isOfficer: true, viewerUserId: user.id, sessionMemberUserId: ownerUserId })) {
    return NextResponse.json({ error: "You can't verify your own study hours. Ask another officer." }, { status: 403 });
  }

  const updates = verify
    ? { verified_by: user.id, verified_at: new Date().toISOString() }
    : { verified_by: null, verified_at: null };

  const { data, error } = await supabase
    .from("study_hours")
    .update(updates)
    .eq("id", id)
    .eq("org_id", orgId)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}
