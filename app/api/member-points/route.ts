import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_ELIGIBILITY_MIN, getEligibilityMin, getPointRules } from "@/lib/attendance-points";
import { dbError } from "@/lib/api/errors";
import { requirePermission } from "@/lib/api-org-role";
import { getMemberProfileForUser, pointsAccess } from "@/lib/point-access";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const orgId = new URL(request.url).searchParams.get("org_id");
  if (!orgId) return NextResponse.json({ error: "org_id required" }, { status: 400 });

  const access = await pointsAccess(supabase, orgId, user.id);
  if (access.refused) return access.refused;
  const isOfficer = access.manages;

  let entriesQuery = supabase
    .from("member_point_entries")
    .select("*")
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .limit(isOfficer ? 500 : 200);

  if (!isOfficer) {
    const profile = await getMemberProfileForUser(supabase, orgId, user.id);
    if (!profile) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    entriesQuery = entriesQuery.eq("member_id", profile.id);
  }

  const [entriesRes, rules, eligibilityMin] = await Promise.all([
    entriesQuery,
    getPointRules(supabase, orgId),
    getEligibilityMin(supabase, orgId),
  ]);

  if (entriesRes.error) {
    return dbError(entriesRes.error, { where: "member-points.GET", fallback: "Couldn't load points. Try again." });
  }

  return NextResponse.json({
    entries: entriesRes.data ?? [],
    rules,
    eligibilityMin: eligibilityMin ?? DEFAULT_ELIGIBILITY_MIN,
    isOfficer,
  });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { orgId, memberId, points, reason, entryType, category } = await request.json();
  if (!orgId || !memberId || points == null) {
    return NextResponse.json({ error: "orgId, memberId, and points required" }, { status: 400 });
  }

  const denied = await requirePermission(supabase, orgId, "manage_points");
  if (denied) return denied;

  const { data, error } = await supabase.from("member_point_entries").insert({
    org_id: orgId,
    member_id: memberId,
    points: parseInt(String(points), 10),
    reason: reason || "Manual award",
    category: category?.trim() || null,
    entry_type: entryType ?? "earned",
    created_by: user.id,
  }).select().single();

  if (error) return dbError(error, { where: "member-points.POST", fallback: "Those points weren't saved. Try again." });
  return NextResponse.json(data, { status: 201 });
}
