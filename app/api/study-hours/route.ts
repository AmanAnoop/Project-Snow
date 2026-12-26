import { NextResponse } from "next/server";
import { dbError } from "@/lib/api/errors";
import { createClient } from "@/lib/supabase/server";
import { getMemberRole, requirePermission } from "@/lib/api-org-role";
import { canVerifySession, totalSessions } from "@/lib/study-hours";
import { fetchAllRows, fetchPage, pageQuery } from "@/lib/supabase/paging";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const orgId = params.org_id;
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });
  const paging = pageQuery.safeParse(params);
  if (!paging.success) return NextResponse.json({ error: "page and page_size must be whole numbers" }, { status: 400 });

  // The page shown, and separately every entry: the totals never depend on the page.
  const [list, all] = await Promise.all([
    fetchPage((from, to) => supabase
      .from("study_hours")
      .select("*, member_profiles(id, full_name, user_id)", { count: "exact" })
      .eq("org_id", orgId)
      .order("session_date", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to), { page: paging.data.page, pageSize: paging.data.page_size }),
    fetchAllRows(() => supabase
      .from("study_hours")
      .select("id, member_id, hours, verified_at, member_profiles(full_name)", { count: "exact" })
      .eq("org_id", orgId)),
  ]);

  const failed = list.error ?? all.error;
  if (failed) return dbError(failed, { where: "study-hours.list", fallback: "Couldn't load study hours. Try again." });

  return NextResponse.json({ rows: list.data!.rows, hasMore: list.data!.hasMore, totals: totalSessions(all.data!) });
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

  if (error) return dbError(error, { where: "study-hours.POST" });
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

  if (error) return dbError(error, { where: "study-hours.PATCH" });
  return NextResponse.json(data);
}
